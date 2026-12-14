import { useEffect, useState } from "react";
import {
  BookOpen,
  Check,
  Cpu,
  Globe2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import api from "./services/api.js";
import {
  EmptyState,
  FeedbackBanner,
  StatusBadge,
} from "./components/ui/Primitives.jsx";

const CATEGORY_LABELS = {
  policy: "Chính sách",
  faq: "Câu hỏi thường gặp",
  product: "Sản phẩm",
  billing: "Thanh toán",
  technical: "Kỹ thuật",
  account: "Tài khoản",
};

function unwrap(response) {
  return response?.data?.data ?? response?.data ?? response;
}

function formatError(err) {
  const msg = err?.response?.data?.message ?? err?.message;
  return Array.isArray(msg) ? msg.join(". ") : msg || "Đã xảy ra lỗi.";
}

export default function KnowledgeBaseSettings({ isAdmin }) {
  const [articles, setArticles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterStatus, setFilterStatus] = useState("all");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState("");

  // Import URL state
  const [importUrl, setImportUrl] = useState("");
  const [importing, setImporting] = useState(false);

  // RAG Vector settings + Reindex + Upload state
  const [ragSettings, setRagSettings] = useState(null);
  const [thresholdInput, setThresholdInput] = useState(0.65);
  const [savingThreshold, setSavingThreshold] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [uploading, setUploading] = useState(false);

  // Manual Create / Edit state
  const [editingId, setEditingId] = useState("");
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    title: "",
    category: "policy",
    keywords: "",
    content: "",
    status: "published",
  });

  const loadRagSettings = async () => {
    try {
      const data = unwrap(await api.get("/knowledge-base/rag-settings"));
      if (data) {
        setRagSettings(data);
        if (typeof data.rag_similarity_threshold === "number") {
          setThresholdInput(data.rag_similarity_threshold);
        }
      }
    } catch {
      // Bỏ qua nếu endpoint chưa sẵn sàng
    }
  };

  const loadArticles = async () => {
    setLoading(true);
    setError("");
    try {
      const data = unwrap(await api.get("/knowledge-base"));
      setArticles(Array.isArray(data) ? data : []);
      await loadRagSettings();
    } catch (err) {
      setError(formatError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleSaveThreshold = async (event) => {
    event.preventDefault();
    if (!isAdmin || savingThreshold) return;
    setSavingThreshold(true);
    setError("");
    setNotice("");
    try {
      const res = unwrap(
        await api.patch("/knowledge-base/rag-settings", {
          rag_similarity_threshold: Number(thresholdInput),
        }),
      );
      setNotice(
        `Đã lưu ngưỡng Cosine Similarity của doanh nghiệp: ${res?.rag_similarity_threshold ?? thresholdInput}.`,
      );
      await loadRagSettings();
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSavingThreshold(false);
    }
  };

  const handleReindexAll = async () => {
    if (!isAdmin || reindexing) return;
    setReindexing(true);
    setError("");
    setNotice("");
    try {
      const res = unwrap(
        await api.post("/knowledge-base/reindex", { sync: true }),
      );
      setNotice(
        `Đã vector hóa xong ${res?.completed ?? 0} bài tri thức (${res?.total_chunks ?? 0} chunks · 768 chiều).`,
      );
      await loadArticles();
    } catch (err) {
      setError(formatError(err));
    } finally {
      setReindexing(false);
    }
  };

  const handleFileUpload = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !isAdmin || uploading) return;
    if (file.size > 5 * 1024 * 1024) {
      setError("File vượt quá giới hạn tối đa 5 MB.");
      return;
    }
    setUploading(true);
    setError("");
    setNotice("");
    try {
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Không thể đọc file."));
        reader.readAsDataURL(file);
      });
      await api.post("/knowledge-base/upload", {
        file_name: file.name,
        mime_type: file.type || "text/plain",
        content_base64: base64,
        auto_publish: true,
      });
      setNotice(`Đã tải lên "${file.name}", xuất bản và đưa vào hàng đợi vector hóa (BullMQ).`);
      await loadArticles();
    } catch (err) {
      setError(formatError(err));
    } finally {
      setUploading(false);
    }
  };

  useEffect(() => {
    void loadArticles();
  }, []);

  const resetForm = () => {
    setEditingId("");
    setForm({
      title: "",
      category: "policy",
      keywords: "",
      content: "",
      status: "published",
    });
  };

  const handleSaveManual = async (event) => {
    event.preventDefault();
    if (!isAdmin || saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    const keywordList = form.keywords
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);

    const payload = {
      title: form.title.trim(),
      category: form.category,
      content: form.content.trim(),
      ...(keywordList.length > 0 ? { keywords: keywordList } : {}),
      status: form.status,
    };

    try {
      if (editingId) {
        await api.patch(`/knowledge-base/${editingId}`, payload);
        setNotice("Đã cập nhật bài tri thức AI.");
      } else {
        await api.post("/knowledge-base", payload);
        setNotice("Đã thêm bài tri thức mới cho AI.");
      }
      resetForm();
      await loadArticles();
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleImportUrl = async (event) => {
    event.preventDefault();
    if (!isAdmin || importing || !importUrl.trim()) return;
    setImporting(true);
    setError("");
    setNotice("");
    try {
      const res = unwrap(
        await api.post("/knowledge-base/import-url", {
          url: importUrl.trim(),
        }),
      );
      setNotice(
        `Đã quét ${res?.imported_count ?? 0} mục từ ${res?.source_url || importUrl.trim()} (trạng thái Nháp — vui lòng kiểm tra và bấm Duyệt).`,
      );
      setFilterStatus("draft");
      await loadArticles();
    } catch (err) {
      setError(formatError(err));
    } finally {
      setImporting(false);
    }
  };

  const handleApprove = async (article) => {
    if (!isAdmin || busyId) return;
    setBusyId(article.kb_id);
    setError("");
    setNotice("");
    try {
      await api.patch(`/knowledge-base/${article.kb_id}`, {
        status: "published",
      });
      setNotice(`Đã duyệt bài "${article.title}" — AI có thể sử dụng ngay.`);
      await loadArticles();
    } catch (err) {
      setError(formatError(err));
    } finally {
      setBusyId("");
    }
  };

  const handleDelete = async (article) => {
    if (!isAdmin || busyId) return;
    if (!window.confirm(`Xóa bài tri thức "${article.title}"?`)) return;
    setBusyId(article.kb_id);
    setError("");
    setNotice("");
    try {
      await api.delete(`/knowledge-base/${article.kb_id}`);
      if (editingId === article.kb_id) resetForm();
      setNotice(`Đã xóa bài "${article.title}".`);
      await loadArticles();
    } catch (err) {
      setError(formatError(err));
    } finally {
      setBusyId("");
    }
  };

  const startEdit = (article) => {
    setEditingId(article.kb_id);
    setForm({
      title: article.title || "",
      category: article.category || "policy",
      keywords: Array.isArray(article.keywords) ? article.keywords.join(", ") : "",
      content: article.content || "",
      status: article.status || "published",
    });
    setNotice("");
    setError("");
  };

  const draftCount = articles.filter((a) => a.status === "draft").length;
  const publishedCount = articles.filter((a) => a.status === "published").length;
  const visibleArticles = articles.filter((a) =>
    filterStatus === "all" ? true : a.status === filterStatus,
  );

  return (
    <div className="settings-section-stack">
      {error && <FeedbackBanner tone="danger">{error}</FeedbackBanner>}
      {notice && <FeedbackBanner tone="success">{notice}</FeedbackBanner>}

      <section className="settings-card">
        <div className="settings-card-heading">
          <div>
            <h3 className="kb-heading-title">
              <Cpu size={16} aria-hidden="true" />
              Chỉ mục Vector RAG &amp; Ngưỡng Cosine Similarity
            </h3>
            <p>
              Mô hình: <code>{ragSettings?.embedding_model || "gemini-embedding-001"}</code> ({ragSettings?.embedding_dim || 768} chiều, chuẩn hóa L2) ·{" "}
              Đã vector hóa: <strong>{ragSettings?.indexed_articles ?? 0}/{ragSettings?.total_published ?? publishedCount}</strong> bài ({ragSettings?.total_chunks ?? 0} chunks).
            </p>
          </div>
          {isAdmin && (
            <button
              type="button"
              className="workspace-secondary-button"
              disabled={reindexing}
              onClick={() => void handleReindexAll()}
            >
              <RefreshCw size={14} className={reindexing ? "spin" : ""} />{" "}
              {reindexing ? "Đang vector hóa..." : "Vector hóa lại tất cả"}
            </button>
          )}
        </div>
        {isAdmin && (
          <form
            onSubmit={handleSaveThreshold}
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "12px",
              alignItems: "center",
              justifyContent: "space-between",
              paddingTop: "8px",
            }}
          >
            <label style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "13.5px" }}>
              <span>Ngưỡng Cosine Lớp 1 (dưới ngưỡng tự chuyển nhân viên):</span>
              <input
                type="range"
                min="0.30"
                max="0.90"
                step="0.01"
                value={thresholdInput}
                onChange={(e) => setThresholdInput(Number(e.target.value))}
              />
              <strong style={{ minWidth: "42px", color: "#0f766e" }}>
                {Number(thresholdInput).toFixed(2)}
              </strong>
            </label>
            <button
              type="submit"
              className="settings-save-button"
              disabled={savingThreshold}
            >
              {savingThreshold ? "Đang lưu..." : "Lưu ngưỡng RAG"}
            </button>
          </form>
        )}
      </section>

      {isAdmin && (
        <form className="settings-card" onSubmit={handleImportUrl}>
          <div className="settings-card-heading">
            <div>
              <h3>Quét từ Website hoặc Tải lên Tài liệu Chính sách</h3>
              <p>
                Dán URL website (chống SSRF) hoặc tải lên file <code>.txt</code>, <code>.md</code>, <code>.pdf</code> (tối đa 5 MB) để cắt chunk (overlap 14%) và vector hóa tự động.
              </p>
            </div>
            <label
              className="workspace-secondary-button"
              style={{ cursor: uploading ? "wait" : "pointer", display: "inline-flex", alignItems: "center", gap: "6px" }}
            >
              <Upload size={14} />
              {uploading ? "Đang tải file..." : "Tải lên .txt / .md / .pdf"}
              <input
                type="file"
                accept=".txt,.md,.markdown,.pdf,text/plain,text/markdown,application/pdf"
                disabled={uploading}
                onChange={handleFileUpload}
                style={{ display: "none" }}
              />
            </label>
          </div>
          <div className="kb-import-row">
            <input
              type="url"
              required
              disabled={importing}
              value={importUrl}
              onChange={(e) => setImportUrl(e.target.value)}
              placeholder="http://127.0.0.1:3105 hoặc https://shop.example.com"
              className="kb-import-input"
            />
            <button
              type="submit"
              className="settings-save-button"
              disabled={importing || !importUrl.trim()}
            >
              {importing ? (
                <>
                  <RefreshCw size={15} className="spin" /> Đang quét website...
                </>
              ) : (
                <>
                  <Globe2 size={15} /> Quét từ Website
                </>
              )}
            </button>
          </div>
        </form>
      )}

      {isAdmin && (
        <form className="settings-card" onSubmit={handleSaveManual}>
          <div className="settings-card-heading">
            <div>
              <h3>{editingId ? "Chỉnh sửa bài tri thức AI" : "Thêm bài tri thức thủ công"}</h3>
              <p>
                AI chỉ trả lời tự động dựa trên các bài <strong>Đã duyệt</strong> của doanh nghiệp này.
              </p>
            </div>
            {editingId && (
              <button
                type="button"
                className="workspace-secondary-button"
                onClick={resetForm}
              >
                <X size={14} /> Hủy sửa
              </button>
            )}
          </div>

          <div className="settings-profile-fields">
            <label className="settings-field">
              <span>Tiêu đề bài tri thức</span>
              <input
                required
                minLength={2}
                value={form.title}
                onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                placeholder="Ví dụ: Chính sách bảo hành 12 tháng & đổi trả 30 ngày"
              />
            </label>

            <label className="settings-field">
              <span>Danh mục</span>
              <select
                value={form.category}
                onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}
              >
                {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>

            <label className="settings-field">
              <span>Từ khóa tìm kiếm</span>
              <input
                value={form.keywords}
                onChange={(e) => setForm((p) => ({ ...p, keywords: e.target.value }))}
                placeholder="bảo hành, đổi trả, 12 tháng, 30 ngày"
              />
              <small className="settings-field-hint">
                Phân tách bằng dấu phẩy — bỏ trống để hệ thống tự trích xuất.
              </small>
            </label>

            <label className="settings-field">
              <span>Trạng thái</span>
              <select
                value={form.status}
                onChange={(e) => setForm((p) => ({ ...p, status: e.target.value }))}
              >
                <option value="published">Đã duyệt (AI dùng ngay)</option>
                <option value="draft">Chờ duyệt (Nháp)</option>
              </select>
            </label>

            <label className="settings-field settings-field-full">
              <span>Nội dung chi tiết</span>
              <textarea
                required
                minLength={10}
                rows={4}
                value={form.content}
                onChange={(e) => setForm((p) => ({ ...p, content: e.target.value }))}
                placeholder="Nhập quy định chính xác để Trợ lý AI trích dẫn trả lời khách hàng..."
              />
            </label>
          </div>

          <footer className="settings-card-footer">
            <span />
            <button
              type="submit"
              className="settings-save-button"
              disabled={saving}
            >
              {editingId ? <Check size={15} /> : <Plus size={15} />}
              {saving
                ? "Đang lưu..."
                : editingId
                  ? "Lưu thay đổi"
                  : "Thêm bài tri thức"}
            </button>
          </footer>
        </form>
      )}

      <section className="settings-card">
        <div className="settings-card-heading">
          <div>
            <h3 className="kb-heading-title">
              <BookOpen size={16} aria-hidden="true" />
              Danh sách bài tri thức ({articles.length})
            </h3>
            <p>
              Đã duyệt: <strong>{publishedCount}</strong> · Chờ duyệt (Nháp): <strong>{draftCount}</strong>
            </p>
          </div>
          <div className="kb-filter-bar">
            {[
              { id: "all", label: `Tất cả (${articles.length})` },
              { id: "draft", label: `Chờ duyệt (${draftCount})` },
              { id: "published", label: `Đã duyệt (${publishedCount})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`workspace-secondary-button kb-filter-btn ${filterStatus === tab.id ? "kb-filter-btn--active" : ""}`}
                onClick={() => setFilterStatus(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <EmptyState live>Đang tải Kho tri thức AI...</EmptyState>
        ) : visibleArticles.length === 0 ? (
          <EmptyState>
            Chưa có bài tri thức nào trong mục này. Hãy nhập tay hoặc dán link website doanh nghiệp để quét tự động.
          </EmptyState>
        ) : (
          <div className="kb-list">
            {visibleArticles.map((article) => {
              const isDraft = article.status === "draft";
              const busy = busyId === article.kb_id;
              return (
                <article
                  key={article.kb_id}
                  className={`kb-article-card ${isDraft ? "kb-article-card--draft" : ""}`}
                >
                  <div className="kb-article-header">
                    <div>
                      <strong className="kb-article-title">{article.title}</strong>
                      <div className="kb-article-meta">
                        <StatusBadge tone={isDraft ? "warning" : "success"} dot>
                          {isDraft ? "Chờ duyệt (Nháp)" : "Đang dùng cho AI"}
                        </StatusBadge>
                        {!isDraft && (
                          <StatusBadge
                            tone={
                              article.embedding_status === "completed"
                                ? "success"
                                : article.embedding_status === "failed"
                                  ? "danger"
                                  : "warning"
                            }
                          >
                            {article.embedding_status === "completed"
                              ? `Vector: ${article.chunk_count || 1} chunks`
                              : article.embedding_status === "processing"
                                ? "Đang vector hóa..."
                                : article.embedding_status === "failed"
                                  ? "Lỗi vector hóa"
                                  : "Chờ vector hóa"}
                          </StatusBadge>
                        )}
                        <span className="kb-article-meta-text">
                          {CATEGORY_LABELS[article.category] || article.category}
                        </span>
                        {article.source_url && (
                          <span className="kb-article-meta-text">
                            Nguồn: {article.source_url}
                          </span>
                        )}
                      </div>
                    </div>

                    {isAdmin && (
                      <div className="kb-article-actions">
                        {isDraft && (
                          <button
                            type="button"
                            className="settings-save-button"
                            disabled={busy}
                            onClick={() => void handleApprove(article)}
                          >
                            <Check size={14} /> Duyệt
                          </button>
                        )}
                        <button
                          type="button"
                          className="workspace-secondary-button"
                          disabled={busy}
                          onClick={() => startEdit(article)}
                        >
                          <Pencil size={13} /> Sửa
                        </button>
                        <button
                          type="button"
                          className="workspace-secondary-button"
                          disabled={busy}
                          onClick={() => void handleDelete(article)}
                        >
                          <Trash2 size={13} /> Xóa
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Render text thuần để chống XSS tuyệt đối */}
                  <p className="kb-article-content">
                    {article.content}
                  </p>

                  {Array.isArray(article.keywords) && article.keywords.length > 0 && (
                    <div className="kb-article-keywords">
                      Từ khóa: {article.keywords.join(", ")}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
