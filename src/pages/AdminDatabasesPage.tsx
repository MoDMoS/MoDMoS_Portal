import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import {
  api,
  type AdminDatabaseRows,
  type AdminDatabaseSummary,
  type AdminDatabaseTable,
  type AdminSqlQueryResult,
} from '../api';
import { AdminShell, useAdminGate } from './AdminShell';

type MainTab = 'browse' | 'sql';
type SqlClassification = 'read' | 'write' | 'destructive';

function formatCell(value: unknown) {
  if (value == null) return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function formatEstimate(value: number | null) {
  if (value == null || Number.isNaN(value)) return null;
  return value.toLocaleString('th-TH');
}

function connectionStatus(entry: AdminDatabaseSummary) {
  if (!entry.configured) return { label: 'ยังไม่ตั้งค่า', tone: 'muted' as const };
  if (entry.connected) return { label: 'เชื่อมต่อแล้ว', tone: 'ok' as const };
  return { label: 'เชื่อมต่อไม่ได้', tone: 'bad' as const };
}

function stripSqlComments(sql: string) {
  return sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
}

function classifySqlClient(sqlRaw: string): SqlClassification | null {
  const cleaned = stripSqlComments(sqlRaw).trim().replace(/;+\s*$/, '');
  if (!cleaned || cleaned.includes(';')) return null;
  const normalized = cleaned.replace(/^\(+/, '').trim();
  const first = normalized.match(/^([A-Za-z]+)/)?.[1]?.toUpperCase();
  if (!first) return null;

  if (first === 'WITH') {
    if (/\b(DROP|TRUNCATE|DELETE|ALTER)\b/i.test(normalized)) return 'destructive';
    if (/\b(INSERT|UPDATE|CREATE|GRANT|REVOKE|COPY|VACUUM|MERGE)\b/i.test(normalized)) {
      return 'write';
    }
    return 'read';
  }
  if (['SELECT', 'SHOW', 'EXPLAIN', 'VALUES', 'TABLE'].includes(first)) return 'read';
  if (['DROP', 'TRUNCATE', 'DELETE', 'ALTER'].includes(first)) return 'destructive';
  if (first === 'VACUUM' && /\bFULL\b/i.test(normalized)) return 'destructive';
  if (
    [
      'INSERT',
      'UPDATE',
      'CREATE',
      'GRANT',
      'REVOKE',
      'COPY',
      'VACUUM',
      'REINDEX',
      'CLUSTER',
      'COMMENT',
      'ANALYZE',
      'REFRESH',
      'CALL',
      'DO',
      'SET',
      'RESET',
      'DISCARD',
      'LOCK',
      'NOTIFY',
      'LISTEN',
      'UNLISTEN',
      'PREPARE',
      'EXECUTE',
      'DEALLOCATE',
      'MERGE',
    ].includes(first)
  ) {
    return 'write';
  }
  return 'destructive';
}

export function AdminDatabasesPage() {
  const { allowed, redirect } = useAdminGate('/admin/databases');
  const [databases, setDatabases] = useState<AdminDatabaseSummary[]>([]);
  const [tables, setTables] = useState<AdminDatabaseTable[]>([]);
  const [rows, setRows] = useState<AdminDatabaseRows | null>(null);
  const [selectedId, setSelectedId] = useState<string>('');
  const [selectedTable, setSelectedTable] = useState<{ schema: string; name: string } | null>(
    null,
  );
  const [tableQuery, setTableQuery] = useState('');
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [loadingDatabases, setLoadingDatabases] = useState(true);
  const [loadingTables, setLoadingTables] = useState(false);
  const [loadingRows, setLoadingRows] = useState(false);
  const [mainTab, setMainTab] = useState<MainTab>('browse');
  const [sqlText, setSqlText] = useState('SELECT 1;');
  const [sqlResult, setSqlResult] = useState<AdminSqlQueryResult | null>(null);
  const [runningSql, setRunningSql] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmToken, setConfirmToken] = useState('');
  const [pendingSql, setPendingSql] = useState<string | null>(null);

  const selectedDatabase = useMemo(
    () => databases.find((entry) => entry.id === selectedId) ?? null,
    [databases, selectedId],
  );

  const filteredTables = useMemo(() => {
    const query = tableQuery.trim().toLowerCase();
    if (!query) return tables;
    return tables.filter((table) => {
      const full = `${table.schema}.${table.name}`.toLowerCase();
      return full.includes(query) || table.name.toLowerCase().includes(query);
    });
  }, [tableQuery, tables]);

  const loadDatabases = useCallback(async () => {
    setLoadingDatabases(true);
    setError('');
    try {
      const next = await api.get<AdminDatabaseSummary[]>('/admin/databases');
      setDatabases(next);
      setSelectedId((current) => current || next.find((entry) => entry.connected)?.id || next[0]?.id || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'โหลดรายการฐานข้อมูลไม่สำเร็จ');
    } finally {
      setLoadingDatabases(false);
    }
  }, []);

  const loadTables = useCallback(async (databaseId: string) => {
    if (!databaseId) return;
    setLoadingTables(true);
    setError('');
    setTables([]);
    setRows(null);
    setSelectedTable(null);
    setTableQuery('');
    setPage(1);
    try {
      setTables(await api.get<AdminDatabaseTable[]>(`/admin/databases/${databaseId}/tables`));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'โหลดตารางไม่สำเร็จ');
    } finally {
      setLoadingTables(false);
    }
  }, []);

  const loadRows = useCallback(
    async (databaseId: string, schema: string, table: string, nextPage = 1) => {
      if (!databaseId) return;
      setLoadingRows(true);
      setError('');
      try {
        const data = await api.get<AdminDatabaseRows>(
          `/admin/databases/${databaseId}/tables/${encodeURIComponent(schema)}/${encodeURIComponent(table)}?page=${nextPage}&limit=50`,
        );
        setRows(data);
        setPage(nextPage);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'โหลดข้อมูลตารางไม่สำเร็จ');
      } finally {
        setLoadingRows(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (allowed) void loadDatabases();
  }, [allowed, loadDatabases]);

  useEffect(() => {
    if (allowed && selectedId && selectedDatabase?.connected) {
      void loadTables(selectedId);
    }
  }, [allowed, loadTables, selectedDatabase?.connected, selectedId]);

  useEffect(() => {
    if (allowed && selectedId && selectedTable && mainTab === 'browse') {
      void loadRows(selectedId, selectedTable.schema, selectedTable.name, page);
    }
  }, [allowed, loadRows, mainTab, page, selectedId, selectedTable]);

  if (redirect) return redirect;

  const totalPages =
    rows?.total != null ? Math.max(1, Math.ceil(rows.total / rows.limit)) : null;

  function selectDatabase(id: string) {
    setSelectedId(id);
    setSelectedTable(null);
    setRows(null);
    setPage(1);
    setSqlResult(null);
    setError('');
  }

  function selectTable(schema: string, name: string) {
    setSelectedTable({ schema, name });
    setPage(1);
    setMainTab('browse');
  }

  async function postSql(
    sql: string,
    options: { acknowledged?: boolean; confirmToken?: string } = {},
  ) {
    if (!selectedId) return;
    setRunningSql(true);
    setError('');
    try {
      const result = await api.post<AdminSqlQueryResult>(
        `/admin/databases/${selectedId}/query`,
        {
          sql,
          acknowledged: Boolean(options.acknowledged),
          confirmToken: options.confirmToken ?? null,
        },
      );
      setSqlResult(result);
      setConfirmOpen(false);
      setPendingSql(null);
      setConfirmToken('');
    } catch (err) {
      setSqlResult(null);
      setError(err instanceof Error ? err.message : 'รัน SQL ไม่สำเร็จ');
    } finally {
      setRunningSql(false);
    }
  }

  async function runSql() {
    if (!selectedDatabase?.connected || runningSql) return;
    const sql = sqlText.trim();
    if (!sql) {
      setError('กรุณาใส่คำสั่ง SQL');
      return;
    }

    const classification = classifySqlClient(sql);
    if (!classification) {
      setError('อนุญาตเพียงหนึ่งคำสั่ง และต้องขึ้นต้นด้วย keyword ที่รู้จัก');
      return;
    }

    if (classification === 'read') {
      await postSql(sql);
      return;
    }

    if (classification === 'write') {
      const ok = window.confirm(
        `คำสั่งนี้จะแก้ไขข้อมูลใน ${selectedDatabase.name}\nต้องการรันต่อหรือไม่?`,
      );
      if (!ok) return;
      await postSql(sql, { acknowledged: true });
      return;
    }

    setPendingSql(sql);
    setConfirmToken('');
    setConfirmOpen(true);
  }

  async function confirmDestructive() {
    if (!pendingSql || !selectedDatabase) return;
    const token = confirmToken.trim();
    if (token !== 'CONFIRM' && token !== selectedDatabase.id) {
      setError(`พิมพ์ CONFIRM หรือ ${selectedDatabase.id} เพื่อยืนยัน`);
      return;
    }
    await postSql(pendingSql, { acknowledged: true, confirmToken: token });
  }

  function onSqlKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      void runSql();
    }
  }

  return (
    <AdminShell
      title="Databases"
      description="ดูตารางแบบ read-only หรือรัน SQL จากแท็บ SQL"
      actions={
        <button type="button" className="btn-ghost" onClick={() => void loadDatabases()}>
          รีเฟรช
        </button>
      }
    >
      {error ? <p className="form-error">{error}</p> : null}

      <div className="db-studio">
        <aside className="db-studio__sidebar" aria-label="Database explorer">
          <section className="db-studio__section">
            <h2>ฐานข้อมูล</h2>
            {loadingDatabases ? (
              <p className="admin-muted">กำลังโหลด...</p>
            ) : (
              <ul className="db-studio__db-list">
                {databases.map((entry) => {
                  const status = connectionStatus(entry);
                  return (
                    <li key={entry.id}>
                      <button
                        type="button"
                        className={
                          selectedId === entry.id
                            ? 'db-studio__db db-studio__db--active'
                            : 'db-studio__db'
                        }
                        onClick={() => selectDatabase(entry.id)}
                      >
                        <span className="db-studio__db-row">
                          <span
                            className={`db-studio__dot db-studio__dot--${status.tone}`}
                            aria-hidden="true"
                          />
                          <span className="db-studio__db-name">{entry.name}</span>
                        </span>
                        <span className="db-studio__db-meta">{status.label}</span>
                        {entry.connected && entry.tableCount != null ? (
                          <span className="db-studio__db-meta">
                            {entry.tableCount} ตาราง
                          </span>
                        ) : null}
                        {entry.error ? (
                          <span className="db-studio__db-error">{entry.error}</span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {selectedDatabase?.connected ? (
            <section className="db-studio__section db-studio__section--grow">
              <div className="db-studio__section-head">
                <h2>ตาราง</h2>
                <span className="admin-muted">{filteredTables.length}</span>
              </div>
              <label className="db-studio__search">
                <span className="sr-only">ค้นหาตาราง</span>
                <input
                  className="input"
                  value={tableQuery}
                  onChange={(event) => setTableQuery(event.target.value)}
                  placeholder="ค้นหาตาราง..."
                />
              </label>
              {loadingTables ? (
                <p className="admin-muted">กำลังโหลดตาราง...</p>
              ) : filteredTables.length === 0 ? (
                <p className="admin-muted">ไม่พบตาราง</p>
              ) : (
                <ul className="db-studio__table-list">
                  {filteredTables.map((table) => {
                    const active =
                      selectedTable?.schema === table.schema &&
                      selectedTable?.name === table.name;
                    const estimate = formatEstimate(table.rowEstimate);
                    return (
                      <li key={`${table.schema}.${table.name}`}>
                        <button
                          type="button"
                          className={
                            active
                              ? 'db-studio__table db-studio__table--active'
                              : 'db-studio__table'
                          }
                          onClick={() => selectTable(table.schema, table.name)}
                        >
                          <span className="db-studio__table-name">{table.name}</span>
                          <span className="db-studio__table-meta">
                            {table.schema}
                            {estimate ? ` · ~${estimate}` : ''}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ) : selectedDatabase && !selectedDatabase.connected ? (
            <section className="db-studio__section">
              <p className="admin-muted db-studio__hint">
                เชื่อมต่อ DB นี้ไม่ได้ — ตรวจ env และ Docker network `modmos-db`
              </p>
            </section>
          ) : null}
        </aside>

        <section className="db-studio__main">
          {!selectedDatabase ? (
            <div className="db-studio__empty">
              <p>เลือกฐานข้อมูลจาก sidebar</p>
            </div>
          ) : !selectedDatabase.configured ? (
            <div className="db-studio__empty">
              <p>ยังไม่ได้ตั้ง env บน Portal API สำหรับฐานข้อมูลนี้</p>
            </div>
          ) : !selectedDatabase.connected ? (
            <div className="db-studio__empty">
              <p>เชื่อมต่อฐานข้อมูลนี้ไม่ได้</p>
            </div>
          ) : (
            <>
              <div className="db-studio__tabs" role="tablist" aria-label="Database main view">
                <button
                  type="button"
                  role="tab"
                  aria-selected={mainTab === 'browse'}
                  className={
                    mainTab === 'browse'
                      ? 'db-studio__tab db-studio__tab--active'
                      : 'db-studio__tab'
                  }
                  onClick={() => setMainTab('browse')}
                >
                  Browse
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mainTab === 'sql'}
                  className={
                    mainTab === 'sql'
                      ? 'db-studio__tab db-studio__tab--active'
                      : 'db-studio__tab'
                  }
                  onClick={() => setMainTab('sql')}
                >
                  SQL
                </button>
              </div>

              {mainTab === 'browse' ? (
                !selectedTable ? (
                  <div className="db-studio__empty">
                    <p>เลือกตารางจาก sidebar เพื่อดูข้อมูล</p>
                    <p className="admin-muted">
                      {tables.length} ตารางใน {selectedDatabase.name}
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="db-studio__toolbar">
                      <div className="db-studio__breadcrumb">
                        <span>{selectedDatabase.name}</span>
                        <span aria-hidden="true">/</span>
                        <strong>
                          {selectedTable.schema}.{selectedTable.name}
                        </strong>
                      </div>
                      <div className="db-studio__toolbar-meta">
                        {rows?.total != null ? (
                          <span className="admin-muted">
                            {rows.total.toLocaleString('th-TH')} แถว
                          </span>
                        ) : null}
                        {loadingRows ? <span className="admin-muted">กำลังโหลด...</span> : null}
                      </div>
                    </div>

                    {rows ? (
                      <>
                        <div className="db-studio__grid-wrap">
                          <table className="db-studio__grid">
                            <thead>
                              <tr>
                                <th className="db-studio__col-num">#</th>
                                {rows.columns.map((column) => (
                                  <th key={column}>{column}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {rows.rows.length === 0 ? (
                                <tr>
                                  <td
                                    colSpan={rows.columns.length + 1}
                                    className="db-studio__empty-cell"
                                  >
                                    ไม่มีข้อมูล
                                  </td>
                                </tr>
                              ) : (
                                rows.rows.map((row, index) => (
                                  <tr key={index}>
                                    <td className="db-studio__col-num">
                                      {(page - 1) * rows.limit + index + 1}
                                    </td>
                                    {rows.columns.map((column) => {
                                      const text = formatCell(row[column]);
                                      return (
                                        <td
                                          key={column}
                                          className="db-studio__cell"
                                          title={text}
                                        >
                                          {text}
                                        </td>
                                      );
                                    })}
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>

                        {totalPages && totalPages > 1 ? (
                          <div className="db-studio__pager">
                            <button
                              type="button"
                              className="btn-ghost"
                              disabled={page <= 1 || loadingRows}
                              onClick={() => setPage((current) => Math.max(1, current - 1))}
                            >
                              ← ก่อนหน้า
                            </button>
                            <span className="admin-muted">
                              หน้า {page} / {totalPages}
                            </span>
                            <button
                              type="button"
                              className="btn-ghost"
                              disabled={page >= totalPages || loadingRows}
                              onClick={() =>
                                setPage((current) => Math.min(totalPages, current + 1))
                              }
                            >
                              ถัดไป →
                            </button>
                          </div>
                        ) : null}
                      </>
                    ) : null}
                  </>
                )
              ) : (
                <div className="db-studio__sql">
                  <div className="db-studio__sql-toolbar">
                    <div className="db-studio__breadcrumb">
                      <span>{selectedDatabase.name}</span>
                      <span aria-hidden="true">/</span>
                      <strong>SQL</strong>
                    </div>
                    <div className="db-studio__toolbar-meta">
                      <span className="admin-muted">Ctrl/Cmd + Enter เพื่อรัน</span>
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={runningSql}
                        onClick={() => void runSql()}
                      >
                        {runningSql ? 'กำลังรัน...' : 'Run'}
                      </button>
                    </div>
                  </div>

                  <label className="db-studio__sql-editor-label">
                    <span className="sr-only">SQL editor</span>
                    <textarea
                      className="db-studio__sql-editor"
                      value={sqlText}
                      onChange={(event) => setSqlText(event.target.value)}
                      onKeyDown={onSqlKeyDown}
                      spellCheck={false}
                      rows={10}
                      placeholder="SELECT * FROM ..."
                    />
                  </label>

                  {sqlResult ? (
                    <div className="db-studio__sql-result">
                      <div className="db-studio__sql-meta">
                        <span>
                          {sqlResult.command} · {sqlResult.rowCount.toLocaleString('th-TH')} rows
                          {sqlResult.truncated ? ' (truncated)' : ''}
                        </span>
                        <span className="admin-muted">{sqlResult.durationMs} ms</span>
                      </div>
                      {sqlResult.columns.length > 0 ? (
                        <div className="db-studio__grid-wrap">
                          <table className="db-studio__grid">
                            <thead>
                              <tr>
                                <th className="db-studio__col-num">#</th>
                                {sqlResult.columns.map((column) => (
                                  <th key={column}>{column}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {sqlResult.rows.length === 0 ? (
                                <tr>
                                  <td
                                    colSpan={sqlResult.columns.length + 1}
                                    className="db-studio__empty-cell"
                                  >
                                    ไม่มีแถว
                                  </td>
                                </tr>
                              ) : (
                                sqlResult.rows.map((row, index) => (
                                  <tr key={index}>
                                    <td className="db-studio__col-num">{index + 1}</td>
                                    {sqlResult.columns.map((column) => {
                                      const text = formatCell(row[column]);
                                      return (
                                        <td
                                          key={column}
                                          className="db-studio__cell"
                                          title={text}
                                        >
                                          {text}
                                        </td>
                                      );
                                    })}
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <p className="db-studio__sql-ok">
                          OK — {sqlResult.rowCount.toLocaleString('th-TH')} rows affected
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="admin-muted db-studio__sql-hint">
                      non-SELECT จะถามยืนยัน · DROP/DELETE/ALTER ต้องพิมพ์ CONFIRM หรือ{' '}
                      {selectedDatabase.id}
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {confirmOpen && selectedDatabase ? (
        <div className="db-studio__modal-backdrop" role="presentation">
          <div
            className="db-studio__modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="sql-confirm-title"
          >
            <h3 id="sql-confirm-title">ยืนยันคำสั่งทำลายข้อมูล</h3>
            <p>
              จะรันคำสั่ง destructive บน <strong>{selectedDatabase.name}</strong>
              — พิมพ์ <code>CONFIRM</code> หรือ <code>{selectedDatabase.id}</code>
            </p>
            <input
              className="input"
              value={confirmToken}
              onChange={(event) => setConfirmToken(event.target.value)}
              placeholder={`CONFIRM หรือ ${selectedDatabase.id}`}
              autoFocus
            />
            <div className="db-studio__modal-actions">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => {
                  setConfirmOpen(false);
                  setPendingSql(null);
                  setConfirmToken('');
                }}
              >
                ยกเลิก
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={runningSql}
                onClick={() => void confirmDestructive()}
              >
                ยืนยันและรัน
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </AdminShell>
  );
}
