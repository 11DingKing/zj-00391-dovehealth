import { v4 as uuidv4 } from "uuid";
import { getDb } from "../db";
import { Rider } from "../models/types";

export interface CreateRiderParams {
  name: string;
  phone?: string;
  age?: number;
  gender?: string;
  max_heart_rate?: number;
  resting_heart_rate?: number;
}

export class RiderService {
  static getAll(name?: string): Rider[] {
    const db = getDb();
    let sql = "SELECT * FROM riders WHERE 1=1";
    const params: any[] = [];

    if (name) {
      sql += " AND name LIKE ?";
      params.push(`%${name}%`);
    }

    sql += " ORDER BY created_at DESC";
    return db.prepare(sql).all(...params) as Rider[];
  }

  static getById(id: string): Rider | undefined {
    const db = getDb();
    return db.prepare("SELECT * FROM riders WHERE id = ?").get(id) as
      | Rider
      | undefined;
  }

  static create(params: CreateRiderParams): Rider {
    const db = getDb();
    const id = uuidv4();
    const now = new Date().toISOString();

    const age = params.age ?? 30;
    const maxHr = params.max_heart_rate ?? Math.round(220 - age);
    const restingHr = params.resting_heart_rate ?? 70;

    const stmt = db.prepare(`
      INSERT INTO riders (
        id, name, phone, age, gender,
        max_heart_rate, resting_heart_rate, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      id,
      params.name,
      params.phone ?? null,
      params.age ?? null,
      params.gender ?? null,
      maxHr,
      restingHr,
      now,
    );

    return this.getById(id)!;
  }

  static update(
    id: string,
    params: Partial<CreateRiderParams>,
  ): Rider | undefined {
    const db = getDb();
    const rider = this.getById(id);
    if (!rider) return undefined;

    const fields: string[] = [];
    const values: any[] = [];

    if (params.name !== undefined) {
      fields.push("name = ?");
      values.push(params.name);
    }
    if (params.phone !== undefined) {
      fields.push("phone = ?");
      values.push(params.phone);
    }
    if (params.age !== undefined) {
      fields.push("age = ?");
      values.push(params.age);
    }
    if (params.gender !== undefined) {
      fields.push("gender = ?");
      values.push(params.gender);
    }
    if (params.max_heart_rate !== undefined) {
      fields.push("max_heart_rate = ?");
      values.push(params.max_heart_rate);
    }
    if (params.resting_heart_rate !== undefined) {
      fields.push("resting_heart_rate = ?");
      values.push(params.resting_heart_rate);
    }

    if (fields.length === 0) return rider;

    values.push(id);
    const sql = `UPDATE riders SET ${fields.join(", ")} WHERE id = ?`;
    db.prepare(sql).run(...values);

    return this.getById(id);
  }

  static delete(id: string): boolean {
    const db = getDb();
    const result = db.prepare("DELETE FROM riders WHERE id = ?").run(id);
    return result.changes > 0;
  }
}
