// Внутренняя операция. Вызывается с отдельным соединением, без публичного HTTP-маршрута.
import { validateItems, quote, InvalidCart } from '../js/store/quote.js';
import { transaction } from '../db/transaction.js';

export async function createOrder(client, { requestId, items, locationId, customerId = null }) {
  validateItems(items);
  if (!items.length) throw new InvalidCart();
  const ids = items.map(item => item.variantId);
  return transaction(client, async () => {
    const { rows } = await client.query(`
      SELECT v.id, v.code, p.title, v.label, v.sku, v.price_kopecks, v.fulfillment,
             jsonb_build_object('model',p.attributes,'variant',v.attributes,
               'fabric',f.title,'colour',f.colour,'fabricCode',f.code) AS specification
      FROM shop.variant v JOIN shop.product p ON v.product_id=p.id
      LEFT JOIN shop.fabric f ON f.id=v.fabric_id
      WHERE v.code = ANY($1::text[]) AND v.active AND p.deleted_at IS NULL
        AND p.visibility='published' AND (p.publish_at IS NULL OR p.publish_at<=now())
        AND v.price_kopecks IS NOT NULL AND v.fulfillment<>'inquiry'
        AND p.kind<>'bundle'
      ORDER BY v.id FOR SHARE OF p,v`, [ids]);
    const variants = new Map(rows.map(row => [row.code, row]));
    const bill = quote(items, id => Number(variants.get(id)?.price_kopecks));
    const order = await client.query(`
      INSERT INTO shop.orders(request_id,customer_id,goods_kopecks)
      VALUES ($1,$2,$3) RETURNING id,number`, [requestId, customerId, bill.totalKopecks]);
    const orderId = order.rows[0].id;
    const lines = new Map(bill.lines.map(line => [line.variantId, line]));
    // Один порядок блокировок для корзин с пересекающимися товарами.
    for (const variant of rows) {
      const line = lines.get(variant.code);
      const saved = await client.query(`
        INSERT INTO shop.order_line(order_id,variant_id,product_title,variant_label,sku,
          specification,fulfillment,quantity,unit_kopecks)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [orderId, variant.id, variant.title, variant.label, variant.sku,
        variant.specification, variant.fulfillment, line.quantity, line.unitKopecks]);
      if (variant.fulfillment === 'stock') {
        const lineId = saved.rows[0].id;
        await client.query(`
          INSERT INTO inventory.movement(operation_key,location_id,variant_id,line_id,action,quantity)
          VALUES ($1,$2,$3,$4,'reserve',$5)`,
        ['reserve:' + lineId, locationId, variant.id, lineId, line.quantity]);
      }
    }
    return order.rows[0];
  });
}
