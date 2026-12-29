// Материалы старого каталога. Не переносим остатки, цены или артикулы.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { encodePhoto, insertPhoto } from '../server/photos.js';
import { transaction } from './transaction.js';

const examples = [
  {
    code: 'boston7',
    source: '/#boston7',
    assets: ['beige', 'boston7-back'],
    description:
      'Спинка «Бостон 7» плавно переходит в подлокотники. Выберите фиксированное или поворотное основание.',
    colour: 'Бежевый',
    specs: [],
    photos: ['Кресло «Бостон 7»', 'Спинка кресла «Бостон 7»'],
  },
  {
    code: 'relax-sofa',
    source: 'https://mebelsibiri.com/product/divan-relaks',
    assets: ['relax-sofa', 'relax-interior'],
    description:
      'Диван «Релакс» с высокими подлокотниками и двумя подушками. В коллекции есть кресло с такой же обивкой.',
    colour: 'Оливковый',
    specs: [],
    photos: ['Диван «Релакс»', 'Мебель коллекции «Релакс» в гостиной'],
  },
  {
    code: 'bono',
    source: 'https://mebelsibiri.com/magazin/product/kreslo-bono',
    description:
      'Кресло «Боно» с округлой спинкой и ромбовидной стёжкой. Сиденье опирается на ножки из массива берёзы.',
    colour: 'Тауп',
    specs: [
      ['Ширина', '680 мм'],
      ['Глубина', '680 мм'],
      ['Высота', '800 мм'],
      ['Каркас', 'Фанера'],
      ['Ножки', 'Массив берёзы'],
    ],
    photos: ['Кресло «Боно»', 'Стёжка на спинке кресла «Боно»'],
  },
  {
    code: 'bono3',
    source: 'https://mebelsibiri.com/magazin/product/kreslo-bono-3',
    description:
      'Компактное кресло «Боно 3» с высокой спинкой и подлокотниками. На фотографии показана обивка с растительным рисунком.',
    colour: 'Серо-голубой',
    specs: [
      ['Ширина', '550 мм'],
      ['Глубина', '660 мм'],
      ['Высота', '870 мм'],
      ['Высота сиденья', '470 мм'],
    ],
    photos: ['Кресло «Боно 3»', 'Кресло «Боно 3», вид спереди'],
  },
  {
    code: 'boston1',
    source: 'https://mebelsibiri.com/magazin/product/kreslo-boston-1',
    description:
      'У кресла «Бостон 1» гнутоклееный каркас из фанеры и ножки из массива бука. Ткань и цвет ножек можно подобрать под интерьер. Нижнюю часть ножек можно окрасить в золотой или серебристый цвет.',
    specs: [
      ['Ширина', '510 мм'],
      ['Глубина', '580 мм'],
      ['Высота', '800 мм'],
      ['Каркас', 'Гнутоклееная фанера'],
      ['Ножки', 'Массив бука'],
    ],
    colour: 'Синий с чёрно-белым узором',
    photos: [
      'Кресло «Бостон 1» с синей обивкой',
      'Вид со стороны сиденья',
      'Спинка с узором «гусиная лапка»',
      'Профиль кресла «Бостон 1»',
    ],
  },
  {
    code: 'relax-chair',
    source: 'https://mebelsibiri.com/magazin/product/kreslo-relaks',
    description:
      'У кресла «Релакс» есть два варианта глубины. В стандартном исполнении она составляет 950 мм, с удлинённым сиденьем — 1 050 мм. Фабрика может изменить размеры кресла по запросу.',
    specs: [
      ['Длина', '850 мм'],
      ['Глубина', '950 мм'],
      ['С удлинённым сиденьем', '1 050 мм'],
      ['Высота', '920 мм'],
      ['Каркас', 'Гнутоклееная фанера'],
      ['Ножки', 'Массив бука'],
    ],
    colour: 'Оливковый',
    photos: ['Кресло «Релакс» с подушкой', 'Кресло «Релакс», вид сзади'],
  },
];

export async function loadExamples(client) {
  return transaction(client, async () => {
    const added = [];
    for (const entry of examples) {
      const {
        rows: [model],
      } = await client.query(
        `SELECT id,description,attributes,category_id FROM shop.product
        WHERE code=$1 AND deleted_at IS NULL FOR UPDATE`,
        [entry.code]
      );
      if (!model) throw Error('Run db:seed first');
      if (
        model.description ||
        model.attributes.specs ||
        (await client.query('SELECT 1 FROM shop.media WHERE product_id=$1 LIMIT 1', [model.id])).rowCount
      )
        continue;
      const category = entry.code === 'relax-sofa' ? 'sofas' : 'armchairs';
      await client.query(`INSERT INTO shop.category(code,title) VALUES($1,$2) ON CONFLICT(code) DO NOTHING`, [
        category,
        category === 'sofas' ? 'Диваны' : 'Кресла',
      ]);
      await client.query(
        `UPDATE shop.product SET description=$2, attributes=attributes||$3::jsonb,
        category_id=coalesce(category_id,(SELECT id FROM shop.category WHERE code=$4)) WHERE id=$1`,
        [model.id, entry.description, { specs: entry.specs, source: entry.source }, category]
      );
      await client.query(
        `UPDATE shop.variant SET attributes=attributes||$2::jsonb
        WHERE product_id=$1 AND code=ANY($3::text[]) AND NOT attributes ? 'colour'`,
        [
          model.id,
          { colour: entry.colour },
          entry.code === 'boston7' ? ['boston7-swivel', 'boston7-fixed'] : [entry.code + '-standard'],
        ]
      );
      for (const [index, alt] of entry.photos.entries()) {
        const bytes = await readFile(
          new URL(
            entry.assets
              ? '../assets/' + entry.assets[index] + '.webp'
              : './examples/' + entry.code + '-' + (index + 1) + '.webp',
            import.meta.url
          )
        );
        await insertPhoto(client, model.id, index, await encodePhoto(bytes), alt);
      }
      added.push(entry.code);
    }
    return added;
  });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const connectionString = process.env.MIGRATION_DATABASE_URL;
  if (!connectionString) throw Error('Specify MIGRATION_DATABASE_URL');
  const client = new pg.Client({ connectionString });
  try {
    await client.connect();
    console.log('Examples', await loadExamples(client));
  } finally {
    await client.end();
  }
}
