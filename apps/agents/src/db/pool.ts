import pg from "pg";

let pool: pg.Pool | undefined;

export const getPool = () => {
  if (!pool) {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
  }
  return pool;
};

export const closePool = async () => {
  await pool?.end();
  pool = undefined;
};
