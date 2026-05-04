import { useState, useRef, useCallback, useEffect } from 'react';
import * as XLSX from 'xlsx';
import './App.css';

const SYSTEM_PROMPT =
  "You are a precise data extraction engine. Extract ALL data from the paper record image and return ONLY a valid JSON object — no explanation, no markdown, no code fences. The JSON must have exactly two keys: 'headers' (array of column name strings) and 'rows' (array of arrays, each inner array is one row of values matching headers order). If the document is a form, use field names as headers and values as a single row. If it is a table, use the table headers. Use empty string for blank cells.";

const STATUS = { PENDING: 'pending', PROCESSING: 'processing', DONE: 'done', ERROR: 'error' };

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function getMimeType(file) {
  if (file.type) return file.type;
  const ext = file.name.split('.').pop().toLowerCase();
  const map = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf' };
  return map[ext] || 'image/jpeg';
}

function truncateSheetName(name) {
  return name.replace(/[:\\/?*[\]]/g, '_').slice(0, 31);
}

function StatusDot({ status }) {
  return <span className={`status-dot status-${status}`} title={status} />;
}

export default function App() {
  const [apiKey, setApiKey] = useState('');
  const [files, setFiles] = useState([]);
  const [results, setResults] = useState({});
  const [log, setLog] = useState([]);
  const [isExtracting, setIsExtracting] = useState(false);
  const [activeTab, setActiveTab] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef(null);
  const logRef = useRef(null);

  const addLog = useCallback((msg) => {
    const time = new Date().toLocaleTimeString();
    setLog((prev) => [...prev, `[${time}] ${msg}`]);
  }, []);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [log]);

  const addFiles = useCallback((incoming) => {
    const accepted = Array.from(incoming).filter((f) => {
      const ext = f.name.split('.').pop().toLowerCase();
      return ['jpg', 'jpeg', 'png', 'webp', 'pdf'].includes(ext);
    });
    const skipped = Array.from(incoming).length - accepted.length;
    if (skipped > 0) addLog(`Skipped ${skipped} unsupported file(s).`);
    setFiles((prev) => {
      const existing = new Set(prev.map((f) => f.name + f.size));
      return [...prev, ...accepted.filter((f) => !existing.has(f.name + f.size))];
    });
  }, [addLog]);

  const removeFile = (index) => {
    setFiles((prev) => {
      const removed = prev[index];
      const key = removed.name + removed.size;
      const next = prev.filter((_, i) => i !== index);
      setResults((r) => { const c = { ...r }; delete c[key]; return c; });
      setActiveTab((t) => (t === key ? (next[0] ? next[0].name + next[0].size : null) : t));
      return next;
    });
  };

  const onDrop = useCallback((e) => {
    e.preventDefault();
    setIsDragging(false);
    addFiles(e.dataTransfer.files);
  }, [addFiles]);

  const onDragOver = (e) => { e.preventDefault(); setIsDragging(true); };
  const onDragLeave = () => setIsDragging(false);
  const onFileChange = (e) => { addFiles(e.target.files); e.target.value = ''; };

  async function extractFile(file, key) {
    const fileKey = file.name + file.size;
    setResults((r) => ({ ...r, [fileKey]: { status: STATUS.PROCESSING } }));
    addLog(`Processing: ${file.name}`);

    let base64, mimeType;
    try {
      base64 = await fileToBase64(file);
      mimeType = getMimeType(file);
    } catch {
      setResults((r) => ({ ...r, [fileKey]: { status: STATUS.ERROR, error: 'Failed to read file' } }));
      addLog(`Error reading file: ${file.name}`);
      return;
    }

    const isPdf = mimeType === 'application/pdf';
    const contentBlock = isPdf
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: base64 } }
      : { type: 'image', source: { type: 'base64', media_type: mimeType, data: base64 } };

    let response;
    try {
      response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-calls': 'true',
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 4096,
          system: SYSTEM_PROMPT,
          messages: [
            {
              role: 'user',
              content: [contentBlock, { type: 'text', text: 'Extract all data from this document.' }],
            },
          ],
        }),
      });
    } catch (err) {
      setResults((r) => ({ ...r, [fileKey]: { status: STATUS.ERROR, error: 'Network error: ' + err.message } }));
      addLog(`Network error for ${file.name}: ${err.message}`);
      return;
    }

    if (!response.ok) {
      let errMsg = `HTTP ${response.status}`;
      try { const j = await response.json(); errMsg += ': ' + (j.error?.message || JSON.stringify(j)); } catch {}
      setResults((r) => ({ ...r, [fileKey]: { status: STATUS.ERROR, error: errMsg } }));
      addLog(`API error for ${file.name}: ${errMsg}`);
      return;
    }

    let data;
    try { data = await response.json(); } catch {
      setResults((r) => ({ ...r, [fileKey]: { status: STATUS.ERROR, error: 'Invalid API response' } }));
      addLog(`Invalid response for ${file.name}`);
      return;
    }

    const text = data.content?.[0]?.text || '';
    let parsed;
    try {
      parsed = JSON.parse(text);
      if (!Array.isArray(parsed.headers) || !Array.isArray(parsed.rows)) throw new Error('Bad shape');
    } catch {
      setResults((r) => ({ ...r, [fileKey]: { status: STATUS.ERROR, error: 'Could not parse extracted JSON', raw: text } }));
      addLog(`Parse error for ${file.name} — raw response logged`);
      return;
    }

    setResults((r) => ({ ...r, [fileKey]: { status: STATUS.DONE, headers: parsed.headers, rows: parsed.rows } }));
    addLog(`Done: ${file.name} — ${parsed.rows.length} row(s) extracted`);
  }

  async function handleExtract() {
    setIsExtracting(true);
    setLog([]);
    addLog('Starting extraction...');
    let firstDoneKey = null;
    for (const file of files) {
      await extractFile(file, apiKey);
      if (!firstDoneKey) {
        const k = file.name + file.size;
        setResults((prev) => {
          if (prev[k]?.status === STATUS.DONE && !firstDoneKey) {
            firstDoneKey = k;
            setActiveTab(k);
          }
          return prev;
        });
      }
    }
    addLog('All files processed.');
    setIsExtracting(false);
  }

  function handleDownload() {
    const wb = XLSX.utils.book_new();
    for (const file of files) {
      const fileKey = file.name + file.size;
      const result = results[fileKey];
      if (result?.status !== STATUS.DONE) continue;
      const ws = XLSX.utils.aoa_to_sheet([result.headers, ...result.rows]);
      ws['!cols'] = result.headers.map((h, ci) => ({
        wch: Math.min(
          Math.max(String(h).length, ...result.rows.map((r) => String(r[ci] ?? '').length)) + 2,
          60
        ),
      }));
      XLSX.utils.book_append_sheet(wb, ws, truncateSheetName(file.name));
    }
    XLSX.writeFile(wb, 'extracted_records.xlsx');
  }

  const doneFiles = files.filter((f) => results[f.name + f.size]?.status === STATUS.DONE);
  const canExtract = apiKey.trim() && files.length > 0 && !isExtracting;
  const canDownload = doneFiles.length > 0 && !isExtracting;

  const activeResult = activeTab
    ? results[activeTab]
    : doneFiles.length === 1
    ? results[doneFiles[0].name + doneFiles[0].size]
    : null;

  return (
    <div className="app">
      <header className="app-header">
        <div className="app-header-inner">
          <div className="app-logo">
            <span className="app-logo-icon">⬛</span>
            <span className="app-logo-arrow">→</span>
            <span className="app-logo-icon app-logo-icon--green">▦</span>
          </div>
          <h1 className="app-title">Paper to Excel</h1>
          <p className="app-subtitle">Upload scans or photos of paper records — get a clean, downloadable spreadsheet</p>
        </div>
      </header>

      <main className="app-main">
        <section className="card api-key-card">
          <label className="field-label" htmlFor="apikey">
            <span className="field-label-dot field-label-dot--blue" />
            Anthropic API Key
          </label>
          <div className="api-key-row">
            <input
              id="apikey"
              type="password"
              className="api-key-input"
              placeholder="sk-ant-api03-..."
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <p className="hint">
            Key is stored in memory only — never saved to disk or sent anywhere except the Anthropic API.
            Get your key at <code>console.anthropic.com</code>.
          </p>
        </section>

        <section className="card upload-card">
          <label className="field-label">
            <span className="field-label-dot field-label-dot--purple" />
            Upload Files
          </label>
          <div
            className={`drop-zone ${isDragging ? 'drop-zone--active' : ''}`}
            onDrop={onDrop}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && fileInputRef.current?.click()}
            aria-label="Upload files"
          >
            <div className="drop-icon">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="17 8 12 3 7 8" />
                <line x1="12" y1="3" x2="12" y2="15" />
              </svg>
            </div>
            <p className="drop-text">
              Drag &amp; drop files here, or <span className="drop-link">click to browse</span>
            </p>
            <p className="drop-hint">Accepts JPG, PNG, WEBP, PDF — multiple files supported</p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".jpg,.jpeg,.png,.webp,.pdf"
              multiple
              onChange={onFileChange}
              style={{ display: 'none' }}
            />
          </div>

          {files.length > 0 && (
            <ul className="file-list">
              {files.map((file, index) => {
                const fileKey = file.name + file.size;
                const result = results[fileKey] || { status: STATUS.PENDING };
                return (
                  <li key={fileKey} className="file-item">
                    <StatusDot status={result.status} />
                    <div className="file-info">
                      <span className="file-name">{file.name}</span>
                      <span className="file-meta">
                        {(file.size / 1024).toFixed(1)} KB
                        {result.status === STATUS.DONE && ` · ${result.rows.length} row(s)`}
                        {result.status === STATUS.ERROR && (
                          <span className="file-error"> · {result.error}</span>
                        )}
                      </span>
                    </div>
                    {!isExtracting && (
                      <button
                        className="btn-remove"
                        onClick={() => removeFile(index)}
                        aria-label={`Remove ${file.name}`}
                      >
                        ✕
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <div className="action-bar">
          <button className="btn btn-primary" onClick={handleExtract} disabled={!canExtract}>
            {isExtracting ? (
              <>
                <span className="spinner" />
                Extracting…
              </>
            ) : (
              'Extract Data'
            )}
          </button>
          <button className="btn btn-secondary" onClick={handleDownload} disabled={!canDownload}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '6px', verticalAlign: 'middle' }}>
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            Download Excel
          </button>
        </div>

        {doneFiles.length > 0 && (
          <section className="card preview-card">
            <div className="section-header">
              <h2 className="section-title">Data Preview</h2>
              <span className="section-badge">{doneFiles.length} sheet{doneFiles.length > 1 ? 's' : ''}</span>
            </div>
            {doneFiles.length > 1 && (
              <div className="tabs" role="tablist">
                {doneFiles.map((f) => {
                  const k = f.name + f.size;
                  const label = f.name.length > 24 ? f.name.slice(0, 22) + '…' : f.name;
                  return (
                    <button
                      key={k}
                      role="tab"
                      aria-selected={activeTab === k}
                      className={`tab ${activeTab === k ? 'tab--active' : ''}`}
                      onClick={() => setActiveTab(k)}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}
            {activeResult?.status === STATUS.DONE && (
              <div className="table-wrap">
                <table className="preview-table">
                  <thead>
                    <tr>
                      {activeResult.headers.map((h, i) => <th key={i}>{h}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {activeResult.rows.map((row, ri) => (
                      <tr key={ri}>
                        {activeResult.headers.map((_, ci) => (
                          <td key={ci}>{row[ci] ?? ''}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {log.length > 0 && (
          <section className="card log-card">
            <div className="section-header">
              <h2 className="section-title">Activity Log</h2>
            </div>
            <div className="log" ref={logRef}>
              {log.map((line, i) => <div key={i} className="log-line">{line}</div>)}
            </div>
          </section>
        )}
      </main>

      <footer className="app-footer">
        Paper to Excel · Powered by Claude AI · All processing happens in your browser
      </footer>
    </div>
  );
}
