# Admin SQL Console on `/admin/databases`

อัปเดต: 2026-09-06

## Goal

ให้ admin รัน SQL เต็มรูปแบบ (รวม DML/DDL) บนหน้า `/admin/databases` ผ่านแท็บ **SQL** โดยมียืนยัน 2 ชั้น และบันทึก audit ทุกคำสั่ง

## Context

หน้าเดิมเป็น read-only browser (เลือก DB → ตาราง → แถว) ผ่าน `db-viewer` ที่ใช้ `BEGIN READ ONLY`  
ขยายโมดูลเดิม ไม่แยก service ใหม่

## Decisions

| Topic | Choice |
|-------|--------|
| Scope | Full SQL รวม CREATE / ALTER / DROP |
| Auth | `admin:access` เหมือน endpoint อื่น |
| UI | แท็บใน main panel: **Browse** \| **SQL** |
| Safety | non-SELECT → dialog ยืนยัน; destructive → พิมพ์ `CONFIRM` หรือ database id |
| Audit | เก็บทุกคำสั่ง รวม SELECT ใน Portal DB |
| Approach | ขยาย `db-viewer` + `POST /admin/databases/:id/query` |

## Classification

หลัง strip comments / trim / ตัด `;` ท้าย:

| Class | Examples | Frontend gate | Server requires |
|-------|----------|---------------|-----------------|
| `read` | `SELECT`, `WITH…SELECT`, `EXPLAIN`, `SHOW`, `VALUES` | ไม่ต้องยืนยัน | — |
| `write` | `INSERT`, `UPDATE`, `CREATE`, `GRANT`, `ANALYZE`, … | `window.confirm` | `acknowledged: true` |
| `destructive` | `DROP`, `TRUNCATE`, `DELETE`, `ALTER`, unknown keyword | พิมพ์ `CONFIRM` หรือ `id` ของ DB | `confirmToken` ตรง `CONFIRM` หรือ database id |

กฎเพิ่ม:
- อนุญาต **หนึ่ง statement ต่อครั้ง** (มี `;` คั่นหลายคำสั่ง → 400)
- ความยาว SQL สูงสุด 50_000 ตัวอักษร
- ผล SELECT คืนสูงสุด **500 แถว** (บอก `truncated: true` ถ้าเกิน)
- `statement_timeout` = 15_000 ms สำหรับ query path
- Browse path คง `BEGIN READ ONLY` + 8s ตามเดิม

## API

`POST /admin/databases/:id/query`  
Permission: `admin:access`

Request:
```json
{
  "sql": "SELECT 1",
  "acknowledged": false,
  "confirmToken": null
}
```

Response (success):
```json
{
  "classification": "read",
  "command": "SELECT",
  "columns": ["?column?"],
  "rows": [{ "?column?": 1 }],
  "rowCount": 1,
  "truncated": false,
  "durationMs": 12
}
```

สำหรับ non-SELECT: `columns`/`rows` เป็น `[]`, `rowCount` = affected rows

Errors:
- 400 — SQL ว่าง, multi-statement, ยังไม่ acknowledge / confirmToken ผิด
- 404 — database id ไม่รู้จัก / ไม่ได้ตั้ง env
- 500/400 — DB error message ส่งกลับแบบสั้น (บันทึกเต็มใน audit)

## Data model (Portal Prisma)

```prisma
model SqlQueryLog {
  id             String   @id @default(cuid())
  userId         String
  databaseId     String
  sql            String
  classification String
  success        Boolean
  errorMessage   String?
  rowCount       Int?
  durationMs     Int
  createdAt      DateTime @default(now())
  user           User     @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([createdAt])
  @@index([userId])
  @@index([databaseId])
}
```

บันทึกทั้ง success และ failure หลังพยายามรัน (หรือก่อนรันถ้า validation fail — บันทึกเป็น success=false)

## UI

- Toolbar บน main: แท็บ Browse | SQL (ต้องเลือก DB ที่ connected ก่อน)
- แท็บ SQL:
  - textarea editor (monospace)
  - ปุ่ม Run (Ctrl/Cmd+Enter)
  - ผลลัพธ์: ตารางเหมือน Browse หรือข้อความ `OK — N rows affected`
  - error แสดงใต้ editor
- Destructive modal: input พิมพ์ `CONFIRM` หรือ database id + ปุ่มยืนยัน
- ไม่ทำ UI ดู audit ใน v1 (ข้อมูลอยู่ในตาราง `SqlQueryLog`)
- SQL console ไม่ห่อ `BEGIN` (ให้ statement auto-commit; รองรับ VACUUM/DDL ที่ห้ามใน transaction)

## Out of scope

- Multi-statement scripts
- Query history UI / favorites
- Separate permission `admin:sql`
- Export CSV
- Syntax highlighting library (ใช้ textarea พอ)

## Docs to update

- `docs/ecosystem-overview.md` — ระบุว่า Admin Databases มี SQL console
- วันที่อัปเดตที่หัวไฟล์
