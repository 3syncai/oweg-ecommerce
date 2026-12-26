import { defineRouteConfig } from "@medusajs/admin-sdk"
import { DocumentText } from "@medusajs/icons"
import { useCallback, useEffect, useState } from "react"
import { getAdminBackendUrl } from "../../lib/admin-backend"
import { getAdminAuthHeaders } from "../../lib/admin-auth-fetch"
import { withAdminPageAccess } from "../../lib/with-admin-page-access"

type BlogImage = { url: string; key: string; alt_text: string }
type DisplaySize = "small" | "medium" | "large"
type ImageLayout = "horizontal" | "grid"
type Post = { id: string; title: string; slug: string; content: string; published_by: string; images: BlogImage[]; image_layout?: ImageLayout; image_size?: DisplaySize; text_size?: DisplaySize; status: "published" | "unpublished"; published_at: string | null; created_at: string }
type Draft = { title: string; content: string; published_by: string; images: BlogImage[]; image_layout: ImageLayout; image_size: DisplaySize; text_size: DisplaySize }
const blank = (): Draft => ({ title: "", content: "", published_by: "", images: [], image_layout: "grid", image_size: "medium", text_size: "medium" })

async function api(path: string, options: RequestInit = {}) {
  const response = await fetch(`${getAdminBackendUrl()}${path}`, { credentials: "include", cache: "no-store", ...options, headers: getAdminAuthHeaders(options.body ? { "content-type": "application/json" } : undefined) })
  const data = await response.json()
  if (!response.ok) throw new Error(data.message || "Blog request failed.")
  return data
}

function Blogs() {
  const [posts, setPosts] = useState<Post[]>([])
  const [draft, setDraft] = useState<Draft>(blank())
  const [editing, setEditing] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [previewDevice, setPreviewDevice] = useState<"phone" | "laptop">("phone")
  const load = useCallback(async () => { try { const data = await api("/admin/blogs"); setPosts(data.posts || []) } catch (error) { setMessage((error as Error).message) } }, [])
  useEffect(() => { void load() }, [load])
  function edit(post: Post) { setEditing(post.id); setDraft({ title: post.title, content: post.content, published_by: post.published_by, images: post.images || [], image_layout: post.image_layout || "grid", image_size: post.image_size || "medium", text_size: post.text_size || "medium" }); setMessage("") }
  function reset() { setEditing(null); setDraft(blank()); setMessage("") }
  async function upload(files: FileList | null) {
    if (!files?.length) return
    const selected = Array.from(files)
    if (selected.length + draft.images.length > 10 || selected.some(file => !["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024)) { setMessage("Upload up to 10 PNG, JPEG or WebP images, each up to 5 MB."); return }
    setBusy(true); setMessage("Uploading images…")
    try { const body = new FormData(); selected.forEach(file => body.append("files", file)); const response = await fetch(`${getAdminBackendUrl()}/admin/blogs/images`, { method: "POST", credentials: "include", headers: getAdminAuthHeaders(), body }); const data = await response.json(); if (!response.ok) throw new Error(data.message || "Upload failed."); setDraft(value => ({ ...value, images: [...value.images, ...data.images] })); setMessage("Images uploaded.") }
    catch (error) { setMessage((error as Error).message) } finally { setBusy(false) }
  }
  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setMessage("")
    try { await api("/admin/blogs", { method: editing ? "PATCH" : "POST", body: JSON.stringify({ ...draft, ...(editing ? { id: editing } : {}) }) }); reset(); await load(); setMessage("Blog post published and saved.") }
    catch (error) { setMessage((error as Error).message) } finally { setBusy(false) }
  }
  async function status(post: Post) { setBusy(true); try { await api("/admin/blogs", { method: "PATCH", body: JSON.stringify({ action: "status", id: post.id, status: post.status === "published" ? "unpublished" : "published" }) }); await load() } catch (error) { setMessage((error as Error).message) } finally { setBusy(false) } }
  async function remove(post: Post) { if (!window.confirm(`Delete “${post.title}” and its uploaded images? This cannot be undone.`)) return; setBusy(true); try { await api(`/admin/blogs?id=${encodeURIComponent(post.id)}`, { method: "DELETE" }); if (editing === post.id) reset(); await load(); setMessage("Blog post deleted.") } catch (error) { setMessage((error as Error).message) } finally { setBusy(false) } }
  const field: React.CSSProperties = { display: "block", width: "100%", border: "1px solid var(--border-base)", borderRadius: 8, padding: "10px 12px", marginTop: 6, color: "var(--fg-base)", background: "var(--bg-base)" }
  const button: React.CSSProperties = { border: "1px solid var(--border-base)", borderRadius: 7, padding: "8px 12px", color: "var(--fg-base)", background: "var(--bg-base)", cursor: "pointer" }
  const previewImageHeight = { small: 150, medium: 230, large: 330 }[draft.image_size]
  const previewTextSize = { small: 14, medium: 17, large: 20 }[draft.text_size]
  const galleryWidth = { small: 480, medium: 680, large: 900 }[draft.image_size]
  return <main style={{ maxWidth: 1100, margin: "24px auto", padding: 24, color: "var(--fg-base)" }}><h1 style={{ fontSize: 28, fontWeight: 700, color: "var(--fg-base)" }}>Blog posts</h1><p style={{ color: "var(--fg-subtle)" }}>Create and manage the articles shown on the OWEG storefront.</p>
    <form onSubmit={save} style={{ border: "1px solid var(--border-base)", borderRadius: 12, padding: 20, margin: "24px 0", display: "grid", gap: 16, background: "var(--bg-base)" }}><h2 style={{ fontSize: 20, fontWeight: 650, color: "var(--fg-base)" }}>{editing ? "Edit blog post" : "New blog post"}</h2>
      <label>Title<input required maxLength={180} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} style={field} /></label>
      <label>Published by<input required maxLength={100} value={draft.published_by} onChange={event => setDraft({ ...draft, published_by: event.target.value })} style={field} /></label>
      <label>Blog content<textarea required rows={12} value={draft.content} onChange={event => setDraft({ ...draft, content: event.target.value })} style={{ ...field, resize: "vertical" }} /></label>
      <label>Images (up to 10, PNG/JPEG/WebP, 5 MB each)<input type="file" multiple accept="image/png,image/jpeg,image/webp" onChange={event => { void upload(event.target.files); event.target.value = "" }} style={{ ...field, padding: 8 }} /></label>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 12 }}>
        <label>Image arrangement<select value={draft.image_layout} onChange={event => setDraft({ ...draft, image_layout: event.target.value as ImageLayout })} style={field}><option value="grid">Two-column grid</option><option value="horizontal">Horizontal row</option></select></label>
        <label>Image size<select value={draft.image_size} onChange={event => setDraft({ ...draft, image_size: event.target.value as DisplaySize })} style={field}><option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option></select></label>
        <label>Content text size<select value={draft.text_size} onChange={event => setDraft({ ...draft, text_size: event.target.value as DisplaySize })} style={field}><option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option></select></label>
      </div>
      {draft.images.length > 0 && <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>{draft.images.map((image, index) => <div key={image.key} style={{ width: 120 }}><img src={image.url} alt={image.alt_text} style={{ width: 120, height: 90, objectFit: "cover", borderRadius: 8 }} /><button type="button" disabled={busy} onClick={() => setDraft({ ...draft, images: draft.images.filter((_, i) => i !== index) })} style={{ ...button, width: "100%", marginTop: 4 }}>Remove</button></div>)}</div>}
      <section style={{ border: "1px solid var(--border-base)", borderRadius: 10, padding: 14, background: "var(--bg-subtle)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 12 }}><strong>Preview before publishing</strong><div style={{ display: "flex", gap: 8 }}><button type="button" aria-pressed={previewDevice === "phone"} onClick={() => setPreviewDevice("phone")} style={{ ...button, background: previewDevice === "phone" ? "var(--bg-subtle)" : "var(--bg-base)" }}>Phone</button><button type="button" aria-pressed={previewDevice === "laptop"} onClick={() => setPreviewDevice("laptop")} style={{ ...button, background: previewDevice === "laptop" ? "var(--bg-subtle)" : "var(--bg-base)" }}>Laptop</button></div></div>
        <div style={{ width: "100%", maxWidth: previewDevice === "phone" ? 370 : 980, margin: "0 auto", border: "1px solid var(--border-base)", borderRadius: previewDevice === "phone" ? 24 : 10, padding: previewDevice === "phone" ? 18 : 24, background: "var(--bg-base)", color: "var(--fg-base)", boxSizing: "border-box", transition: "max-width 180ms ease" }}>
          <h3 style={{ fontSize: previewDevice === "phone" ? 24 : 34, lineHeight: 1.2, fontWeight: 700, margin: "0 0 10px" }}>{draft.title || "Your blog title will appear here"}</h3>
          <p style={{ color: "var(--fg-subtle)", fontSize: 13, margin: "0 0 18px" }}>{draft.published_by ? `Published by ${draft.published_by}` : "Published by name"} · {new Date().toLocaleDateString("en-IN")} (date set on publish)</p>
          {draft.images.length > 0 && <div style={{ maxWidth: galleryWidth, margin: "0 auto 18px", display: draft.image_layout === "horizontal" ? "flex" : "grid", gridTemplateColumns: draft.image_layout === "grid" ? "repeat(2, minmax(0, 1fr))" : undefined, gap: 10, overflowX: draft.image_layout === "horizontal" ? "auto" : undefined, paddingBottom: draft.image_layout === "horizontal" ? 4 : undefined }}>{draft.images.map(image => <img key={image.key} src={image.url} alt={image.alt_text || draft.title} style={{ width: draft.image_layout === "horizontal" ? (previewDevice === "phone" ? "82%" : "48%") : "100%", height: previewImageHeight, flex: draft.image_layout === "horizontal" ? "0 0 auto" : undefined, objectFit: "contain", background: "var(--bg-subtle)", borderRadius: 8 }} />)}</div>}
          <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: previewTextSize, lineHeight: 1.75, margin: 0 }}>{draft.content || "Your blog content preview will appear here as you type."}</p>
        </div>
      </section>
      <div style={{ display: "flex", gap: 8 }}><button disabled={busy} type="submit" style={{ ...button, background: "#8be25f", borderColor: "#8be25f", color: "#10200a", fontWeight: 700, opacity: busy ? 0.7 : 1 }}>{busy ? "Saving…" : editing ? "Save changes" : "Publish blog"}</button>{editing && <button type="button" disabled={busy} onClick={reset} style={button}>Cancel edit</button>}</div>{message && <p role="status" style={{ color: "var(--fg-base)" }}>{message}</p>}
    </form>
    <section><h2 style={{ fontSize: 20, fontWeight: 650, marginBottom: 12, color: "var(--fg-base)" }}>All posts ({posts.length})</h2>{posts.map(post => <article key={post.id} style={{ border: "1px solid var(--border-base)", borderRadius: 10, padding: 16, margin: "10px 0", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, background: "var(--bg-base)", color: "var(--fg-base)" }}><div style={{ display: "flex", gap: 14, alignItems: "center" }}>{post.images?.[0] && <img src={post.images[0].url} alt="" style={{ width: 72, height: 60, objectFit: "cover", borderRadius: 6 }} />}<div><strong>{post.title}</strong><p style={{ margin: "4px 0", color: "var(--fg-subtle)" }}>By {post.published_by} · {post.published_at ? new Date(post.published_at).toLocaleString("en-IN") : "Not published"} · {post.status}</p><small style={{ color: "var(--fg-subtle)" }}>/blog/{post.slug}</small></div></div><div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}><button disabled={busy} onClick={() => edit(post)} style={button}>Edit</button><button disabled={busy} onClick={() => void status(post)} style={button}>{post.status === "published" ? "Unpublish" : "Publish"}</button><button disabled={busy} onClick={() => void remove(post)} style={{ ...button, color: "var(--fg-error, #ef4444)" }}>Delete</button></div></article>)}{posts.length === 0 && <p style={{ color: "var(--fg-subtle)" }}>No blog posts yet.</p>}</section>
  </main>
}

export const config = defineRouteConfig({ label: "Blogs", icon: DocumentText })
export default withAdminPageAccess(Blogs, "/blogs")
