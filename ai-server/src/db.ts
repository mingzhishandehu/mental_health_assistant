import mysql from 'mysql2/promise'
import { config } from './config.js'

/**
 * MySQL 连接池。
 * dateStrings: true —— DATETIME/DATE 直接以字符串返回（"YYYY-MM-DD HH:mm:ss"），
 * 避免 JS Date 时区转换导致前端展示偏移。
 */
export const pool = mysql.createPool({
  ...config.db,
  waitForConnections: true,
  connectionLimit: 10,
  dateStrings: true,
  charset: 'utf8mb4',
})

/** 查询多行 */
export async function query<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
  const [rows] = await pool.query(sql, params)
  return rows as T[]
}

/** 查询单行（不存在返回 null） */
export async function queryOne<T = any>(sql: string, params: unknown[] = []): Promise<T | null> {
  const rows = await query<T>(sql, params)
  return rows.length > 0 ? rows[0] : null
}

/** 查询标量（如 COUNT(*)） */
export async function scalar(sql: string, params: unknown[] = []): Promise<any> {
  const row = await queryOne<Record<string, any>>(sql, params)
  return row ? Object.values(row)[0] : null
}

/** 增删改，返回 affectedRows / insertId */
export async function execute(sql: string, params: any[] = []) {
  const [result] = await pool.execute(sql, params)
  return result as { affectedRows: number; insertId: number }
}

export async function withTransaction<T>(work: (connection: mysql.PoolConnection) => Promise<T>): Promise<T> {
  const connection = await pool.getConnection()
  try {
    await connection.beginTransaction()
    const result = await work(connection)
    await connection.commit()
    return result
  } catch (error) {
    await connection.rollback()
    throw error
  } finally {
    connection.release()
  }
}
