export async function transaction(client, work) {
  await client.query('BEGIN');
  try {
    await client.query("SET LOCAL search_path = pg_catalog");
    const result = await work();
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}
