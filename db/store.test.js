import { test, before, after } from 'node:test';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import pg from 'pg';
import { migrate, seed } from './setup.js';
import { createOrder } from '../server/orders.js';
import { previewServer } from '../server/preview.js';
import { connectCatalog } from '../server/catalog-db.js';
import { InvalidCart } from '../js/store/quote.js';

const ownerUrl = process.env.TEST_DATABASE_URL;
const readerUrl = process.env.TEST_READER_URL;
if (!ownerUrl || !readerUrl) throw Error('Set TEST_DATABASE_URL and TEST_READER_URL');
const run = randomUUID();
const clients = [];
let owner, second, reader, catalog, locationId, productId, variantId;
const code = 'chair-' + run;
const items = [{ variantId: code, quantity: 1 }];
const query = (sql, args) => owner.query(sql, args);
const one = async (sql, args) => (await query(sql, args)).rows[0];

async function connect(connectionString) {
  const client = new pg.Client({ connectionString });
  await client.connect();
  clients.push(client);
  const { rows } = await client.query('SELECT current_database() AS name, current_user AS role');
  assert.match(rows[0].name, /_test$/);
  return client;
}

before(async () => {
  owner = await connect(ownerUrl);
  second = await connect(ownerUrl);
  reader = await connect(readerUrl);
  const role = (await reader.query('SELECT current_user AS name, current_database() AS db')).rows[0];
  const admin = await one('SELECT current_user AS name, current_database() AS db');
  assert.equal(admin.db, role.db);
  assert.notEqual(admin.name, role.name);
  await migrate(owner);
  await seed(owner);
  const name = pg.escapeIdentifier(role.name);
  await query('GRANT USAGE ON SCHEMA storefront TO ' + name);
  await query('GRANT SELECT ON storefront.offers,storefront.cards,storefront.photos TO ' + name);
  catalog = await connectCatalog(readerUrl);
  productId = (await one(`INSERT INTO shop.product(code,title,visibility)
    VALUES ($1,'Кресло','published') RETURNING id`, [code])).id;
  variantId = (await one(`INSERT INTO shop.variant(code,product_id,active,price_kopecks,fulfillment)
    VALUES ($1,$2,true,120005,'stock') RETURNING id`, [code,productId])).id;
  locationId = (await one(`INSERT INTO inventory.location(code,title,kind)
    VALUES ($1,'А','warehouse') RETURNING id`, [run])).id;
});
after(async () => {
  await catalog?.close();
  await Promise.all(clients.map(client => client.end()));
});

test('Повторная установка, два основания, запрет подмены цены и смены кода', async () => {
  assert.deepEqual(await migrate(owner), []);
  assert.deepEqual(await seed(owner), []);
  const boston = await catalog.estimate(['fixed','swivel'].map(type =>
    ({ variantId: 'boston7-' + type, quantity: 1 })));
  assert.equal(boston.totalKopecks, null);
  await assert.rejects(createOrder(owner,{requestId: randomUUID(),
    items: [{variantId:'boston7-fixed',quantity:1}]}), InvalidCart);
  await assert.rejects(query("UPDATE shop.variant SET code='other' WHERE id=$1",[variantId]), /immutable/);
  await assert.rejects(catalog.estimate([{...items[0], price:1}]), InvalidCart);
});

test('Права витрины и HTTP-расчёт, скрытие удалённой и отложенной карточки', async () => {
  await assert.rejects(connectCatalog(ownerUrl), /permissions/);
  for (const sql of ['SELECT * FROM vault.contact','SELECT * FROM shop.orders',
    'SELECT * FROM inventory.balance','SELECT * FROM integration.link',
    'UPDATE storefront.offers SET price_kopecks=1']) {
    await assert.rejects(reader.query(sql), error => ['42501','55000'].includes(error.code));
  }
  const server = previewServer(catalog).listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    const post = () => fetch(base+'/api/quote', {method:'POST',
      headers:{'Content-Type':'application/json'},body:JSON.stringify(items)});
    assert.match(await (await fetch(base)).text(), /content="postgres"/);
    const offers = await (await fetch(base+'/api/offers')).json();
    assert.deepEqual(offers.find(row => row.variantId===code),{variantId:code,unitKopecks:120005});
    assert.equal((await (await post()).json()).totalKopecks,120005);
    await query('UPDATE shop.product SET deleted_at=now() WHERE id=$1',[productId]);
    assert.equal((await post()).status,400);
    await query("UPDATE shop.product SET deleted_at=NULL,publish_at=now()+interval '1 day' WHERE id=$1",[productId]);
    assert.equal((await post()).status,400);
    await query('UPDATE shop.product SET publish_at=NULL WHERE id=$1',[productId]);
  } finally { server.close(); }
});

async function receive(location, key) {
  return query(`INSERT INTO inventory.movement(operation_key,location_id,variant_id,action,quantity)
    VALUES ($1,$2,$3,'receive',1) ON CONFLICT(operation_key) DO NOTHING`, [key,location,variantId]);
}
const balance = () => one('SELECT on_hand,reserved,available FROM inventory.balance WHERE location_id=$1',[locationId]);

test('Последнее кресло, две транзакции, история цены, отмена и отгрузка', async () => {
  await receive(locationId,run);
  assert.equal((await receive(locationId,run)).rowCount,0);
  const before = await one("SELECT count(*) FROM integration.outbox WHERE entity='order'");
  const result = await Promise.allSettled([owner,second].map(client =>
    createOrder(client,{requestId:randomUUID(),items,locationId})));
  const successes = result.filter(r=>r.status==='fulfilled');
  assert.equal(successes.length,1, String(result[0].reason || result[1].reason));
  assert.match(result.find(r=>r.status==='rejected').reason.message,/insufficient stock/);
  const orderId = successes[0].value.id;
  const line = await one('SELECT * FROM shop.order_line WHERE order_id=$1',[orderId]);
  assert.deepEqual(await balance(),{on_hand:1,reserved:1,available:0});
  assert.equal(Number((await one("SELECT count(*) FROM integration.outbox WHERE entity='order'")).count),
    Number(before.count)+1);
  const other = (await one(`INSERT INTO inventory.location(code,title,kind)
    VALUES ($1,'Б','store') RETURNING id`, ['b-'+run])).id;
  await receive(other,'b-'+run);
  await assert.rejects(query(`INSERT INTO inventory.movement(operation_key,location_id,variant_id,line_id,action,quantity)
    VALUES ($1,$2,$3,$4,'reserve',1)`, ['too-'+run,other,variantId,line.id]), /quantity exceeded/);
  await query('UPDATE shop.variant SET price_kopecks=130000 WHERE id=$1',[variantId]);
  assert.equal((await one('SELECT unit_kopecks FROM shop.order_line WHERE id=$1',[line.id])).unit_kopecks,'120005');
  assert.equal((await catalog.estimate(items)).totalKopecks,130000);
  await assert.rejects(query('UPDATE shop.order_line SET unit_kopecks=1 WHERE id=$1',[line.id]),/immutable/);
  await assert.rejects(query("UPDATE shop.orders SET status='completed' WHERE id=$1",[orderId]),/incomplete/);
  await query("UPDATE shop.orders SET status='cancelled' WHERE id=$1",[orderId]);
  assert.deepEqual(await balance(),{on_hand:1,reserved:0,available:1});
  assert.deepEqual((await query('SELECT status FROM shop.order_history WHERE order_id=$1 ORDER BY id',
    [orderId])).rows.map(r=>r.status),['new','cancelled']);
  const requestId = randomUUID();
  const next = await createOrder(owner,{requestId,items,locationId});
  await assert.rejects(createOrder(owner,{requestId,items,locationId}),{code:'23505'});
  await query(`INSERT INTO inventory.movement(operation_key,location_id,variant_id,line_id,action,quantity)
    SELECT $1,$2,variant_id,id,'ship',quantity FROM shop.order_line WHERE order_id=$3`,
  ['ship-'+run,locationId,next.id]);
  assert.deepEqual(await balance(),{on_hand:0,reserved:0,available:0});
  await assert.rejects(query("UPDATE shop.orders SET status='cancelled' WHERE id=$1",[next.id]),/return required/);
  await query("UPDATE shop.orders SET status='shipped' WHERE id=$1",[next.id]);
});

test('Идентификаторы CRM, защита от дублей, отправка только включённых сущностей', async () => {
  const system = (await one(`INSERT INTO integration.system(code,kind,enabled)
    VALUES ($1,'crm',true) RETURNING id`, [run])).id;
  await query("INSERT INTO integration.rule VALUES ($1,'variant','price','both','shop')",[system]);
  await query("INSERT INTO integration.link(system_id,external_key,variant_id) VALUES ($1,'001',$2)",[system,variantId]);
  await assert.rejects(query("INSERT INTO integration.link(system_id,external_key,variant_id) VALUES ($1,'002',$2)",
    [system,variantId]),{code:'23505'});
  await query("INSERT INTO integration.inbox(system_id,event_key) VALUES ($1,'msg')",[system]);
  await assert.rejects(query("INSERT INTO integration.inbox(system_id,event_key) VALUES ($1,'msg')",[system]),
    {code:'23505'});
  await query("UPDATE shop.product SET title='Тест' WHERE id=$1",[productId]);
  await query('UPDATE shop.variant SET price_kopecks=145000 WHERE id=$1',[variantId]);
  assert.equal((await one('SELECT count(*) FROM integration.delivery WHERE system_id=$1',[system])).count,'1');
  await query('UPDATE integration.system SET enabled=false WHERE id=$1',[system]);
});

test('Атомарное перемещение между точками, запрет списания в минус', async () => {
  const source = (await one(`INSERT INTO inventory.location(code,title,kind)
    VALUES ($1,'Фабрика','factory') RETURNING id`, ['factory-'+run])).id;
  await receive(source,'transfer-'+run);
  const transfer = id => query(`INSERT INTO inventory.transfer(id,source_id,target_id,variant_id,quantity)
    VALUES ($1,$2,$3,$4,1)`, [id,source,locationId,variantId]);
  const id = randomUUID();
  await transfer(id);
  await assert.rejects(transfer(id),{code:'23505'});
  await assert.rejects(transfer(randomUUID()),/insufficient stock/);
  assert.equal((await one('SELECT count(*) FROM inventory.movement WHERE transfer_id=$1',[id])).count,'2');
  assert.equal((await one('SELECT available FROM inventory.balance WHERE location_id=$1',[source])).available,0);
  assert.equal((await balance()).available,1);
});

test('Под заказ без склада, возврат незавершённой транзакции, напоминания', async () => {
  const made = 'custom-'+run;
  await query(`INSERT INTO shop.variant(code,product_id,active,price_kopecks,fulfillment)
    VALUES ($1,$2,true,200000,'made_to_order')`,[made,productId]);
  const order = await createOrder(owner,{requestId:randomUUID(),items:[{variantId:made,quantity:2}]});
  const result = await one('SELECT goods_kopecks,total_kopecks FROM shop.orders WHERE id=$1',[order.id]);
  assert.deepEqual(result,{goods_kopecks:'400000',total_kopecks:null});
  await assert.rejects(query('UPDATE shop.orders SET goods_kopecks=100 WHERE id=$1',[order.id]),/total does not match/);
  const customer = (await one('INSERT INTO shop.customer DEFAULT VALUES RETURNING id')).id;
  const cart = (await one('INSERT INTO shop.cart(customer_id) VALUES ($1) RETURNING id',[customer])).id;
  await query(`INSERT INTO shop.notification(dedup_key,customer_id,cart_id,kind,scheduled_at)
    VALUES ($1,$2,$3,'cart_reminder',now())`,[run,customer,cart]);
  await query('BEGIN');
  const sale = await one(`INSERT INTO shop.orders(request_id,cart_id,customer_id,goods_kopecks)
    VALUES (gen_random_uuid(),$1,$2,200000) RETURNING id`,[cart,customer]);
  await query(`INSERT INTO shop.order_line(order_id,variant_id,product_title,variant_label,
    specification,fulfillment,quantity,unit_kopecks)
    SELECT $1,id,'Кресло',label,'{}',fulfillment,1,price_kopecks FROM shop.variant WHERE code=$2`,[sale.id,made]);
  await query('COMMIT');
  assert.ok((await one('SELECT cancelled_at FROM shop.notification WHERE cart_id=$1',[cart])).cancelled_at);
});
