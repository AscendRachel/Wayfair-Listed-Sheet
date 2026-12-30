// Wayfair sync: upload the Wayfair price file, preview what changes, then apply. It sets only IMPORTED PRICE;
// IMPORTED INVENTORY comes from the Inventory Data page (the All Inventory Export).
import { $, api, ago, confirmBox, download, esc, fmt, money, toast } from "./util.js";
import { go } from "./main.js";

export async function mount(el, params, ctx) {
  const admin = ctx.isAdmin();
  const hist = (await api("/api/wayfair/history")).items;
  await ctx.refreshCounts();
  const c = ctx.counts.counts;
  let preview = null, file = null, clear = true, job = null, watching = false, media = null;

  const draw = () => {
    el.innerHTML = `<div class="section-head"><div><h2>Wayfair sync</h2><p>Upload the Wayfair price file (SupplierPartNumber, Status, skus, CurrentBaseCost). Each row's <b>SupplierPartNumber</b> is matched to the catalog's <b>SPN</b>, and that product gets its <b>IMPORTED PRICE</b>. <b>IMPORTED INVENTORY</b> comes from the <a href="#inventory">Inventory Data</a> upload.</p></div>
      <div class="btnrow"><button class="btn" id="fixes" ${c["mz-price"] ? "" : "disabled"}>Export ${fmt(c["mz-price"] || 0)} price fixes (CSV)</button></div></div>
      <div class="qgrid" style="margin-bottom:16px">${["mz-missing", "mz-stock-off", "mz-zero-on", "mz-price"].map((k) => `<button class="qcard ${c[k] ? "warn" : "zero"}" data-queue="${k}"><span class="qn">${fmt(c[k] || 0)}</span><span class="ql">${esc(ctx.meta.queues[k].label)}</span></button>`).join("")}</div>
      ${admin ? `<div class="card"><h3>Upload a download</h3><p class="muted">The Wayfair price file, CSV or Excel. It sets only the imported price. Nothing changes until you review the preview and click Apply.</p>
        <input type="file" id="file" accept=".csv,.tsv,.txt,.xlsx,.xlsm"></div>` : `<div class="banner">Only admins can import the Wayfair prices.</div>`}
      <div id="job"></div>
      <div id="pv"></div>
      ${admin ? `<div class="card" style="margin-top:16px"><h3>🖼 Import marketplace images</h3><p class="muted">The Wayfair <b>Media Export</b> (one row per image). Its rows are merged by the SKU in column C, so each catalog product gets all its images in the 🖼 M column. Products that aren't in the file keep the images they have.</p>
        <input type="file" id="mfile" accept=".csv,.tsv,.txt,.xlsx,.xlsm"><div id="mpv"></div></div>` : ""}
      <div class="panel" style="margin-top:16px"><h3 style="margin-bottom:8px">Recent imports</h3>${hist.length ? `<div class="tablewrap"><table style="min-width:0"><thead><tr><th>When</th><th>By</th><th>File</th><th class="num">Updated</th><th class="num">Cleared</th></tr></thead><tbody>${hist.map((h) => `<tr><td>${esc(ago(h.at))}</td><td>${esc(h.user)}</td><td>${esc(h.filename)}</td><td class="num">${fmt(h.summary.updated)}</td><td class="num">${fmt(h.summary.cleared)}</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">No imports yet.</p>`}</div>`;
    if (preview) drawPreview();
    if (job) showJob(job);
    if (media) drawMedia();
  };

  const drawMedia = () => {
    const m = media, box = $("#mpv");
    if (!box) return;
    if (m.busy) { box.innerHTML = `<div class="banner" style="margin-top:12px"><b>Reading ${esc(m.filename)}…</b></div>`; return; }
    box.innerHTML = `<div style="margin-top:12px"><div class="stats"><div class="stat"><div class="v">${fmt(m.rows)}</div><div class="l">image rows</div></div>
        <div class="stat"><div class="v">${fmt(m.products)}</div><div class="l">SKUs in file</div></div><div class="stat"><div class="v">${fmt(m.matched)}</div><div class="l">matched to catalog</div></div>
        <div class="stat"><div class="v">${fmt(m.changed)}</div><div class="l">images change</div></div><div class="stat"><div class="v">${fmt(m.not_in_catalog)}</div><div class="l">not in catalog</div></div>
        <div class="stat"><div class="v">${fmt(m.catalog_without)}</div><div class="l">catalog products not in file</div></div></div>
      <p>${fmt(m.images)} image links go to ${fmt(m.matched)} products.${m.skipped ? ` ${fmt(m.skipped)} rows that aren't active images were skipped.` : ""}</p>
      ${m.not_in_catalog ? `<details style="margin:6px 0"><summary class="muted" style="cursor:pointer">SKUs not in the catalog (${fmt(m.not_in_catalog)})</summary><p class="mono hint">${m.not_in_catalog_sample.map(esc).join(", ")}${m.not_in_catalog > m.not_in_catalog_sample.length ? " …" : ""}</p></details>` : ""}
      ${m.sample.length ? `<div class="tablewrap" style="max-height:300px"><table><thead><tr><th>SKU</th><th>Product</th><th>Images</th></tr></thead><tbody>${m.sample.map((x) => `<tr><td class="mono">${esc(x.sku)}</td><td class="name"><div class="t">${esc(x.name)}</div></td>
        <td><div style="display:flex;gap:4px;flex-wrap:wrap">${x.images.slice(0, 6).map((u) => `<img src="${esc(u)}" alt="" loading="lazy" referrerpolicy="no-referrer" style="width:40px;height:40px;object-fit:contain;border:1px solid var(--line, #ddd);border-radius:4px;background:#fff">`).join("")}${x.images.length > 6 ? `<span class="muted">+${x.images.length - 6}</span>` : ""}</div></td></tr>`).join("")}</tbody></table></div><p class="hint">Showing the first ${m.sample.length} products.</p>` : ""}
      <div class="btnrow end"><button class="btn" id="mcancel">Cancel</button><button class="btn primary" id="mapply" ${m.matched ? "" : "disabled"}>Import images for ${fmt(m.matched)} products</button></div></div>`;
  };
  async function uploadMedia(f) {
    media = { busy: true, filename: f.name };
    drawMedia();
    try {
      media = await api("/api/wayfair/images/preview", await f.arrayBuffer(), { headers: { "X-Filename": encodeURIComponent(f.name) } });
    } catch (e) { media = null; toast(e.message, "bad"); }
    if (media) drawMedia(); else if ($("#mpv")) $("#mpv").innerHTML = "";
    const inp = $("#mfile"); if (inp) inp.value = "";
  }

  // The column pickers: which column holds the SKU and which the price.
  const mapForm = (p) => `<div class="formgrid">
    ${["spn", "price"].map((k) => `<label class="field"><span>${{ spn: "Supplier Part Number (SPN) column", price: "Price column" }[k]}</span>
      <select data-map="${k}"><option value="-1">— none —</option>${p.headers.map((h, i) => `<option value="${i}" ${p.mapping[k] === i ? "selected" : ""}>${esc(h)}</option>`).join("")}</select></label>`).join("")}</div>`;

  const drawPreview = () => {
    const p = preview;
    if (!p.ok) {
      $("#pv").innerHTML = `<div class="card" style="margin-top:16px"><div class="banner bad">${esc(p.error)}</div>${mapForm(p)}
        <div class="btnrow" style="margin-top:12px"><button class="btn primary" id="remap">Try again with these columns</button></div></div>`;
      return;
    }
    $("#pv").innerHTML = `<div class="card" style="margin-top:16px"><h3>Preview: ${esc(p.filename)}</h3>
      <div class="stats"><div class="stat"><div class="v">${fmt(p.rows)}</div><div class="l">rows in file</div></div><div class="stat"><div class="v">${fmt(p.matched)}</div><div class="l">products matched by SPN</div></div>
        <div class="stat"><div class="v">${fmt(p.price_changes)}</div><div class="l">price changes</div></div>
        <div class="stat"><div class="v">${fmt(p.not_in_catalog)}</div><div class="l">not in catalog</div></div><div class="stat"><div class="v">${fmt(p.missing_listed)}</div><div class="l">listed but not in file</div></div></div>
      ${p.catalog_without_spn ? `<div class="banner"><b>${fmt(p.catalog_without_spn)} catalog products have no SPN</b>, so this file can't give them a price. Fill in their SPN (the <a href="#catalog?queue=dq-spn">Missing SPN</a> list) and upload again.</div>` : ""}
      ${p.not_in_catalog ? `<details style="margin:6px 0"><summary class="muted" style="cursor:pointer">SPNs in the file that aren't in the catalog (${fmt(p.not_in_catalog)})</summary><p class="mono hint">${p.not_in_catalog_sample.map(esc).join(", ")}${p.not_in_catalog > p.not_in_catalog_sample.length ? " …" : ""}</p></details>` : ""}
      <details style="margin:6px 0 10px"><summary class="muted" style="cursor:pointer">Columns used (change if something looks wrong)</summary>${mapForm(p)}
        <div class="btnrow" style="margin-top:10px"><button class="btn small" id="remap">Re-check with these columns</button></div></details>
      ${p.changes.length ? `<div class="tablewrap" style="max-height:260px"><table><thead><tr><th>SPN</th><th>SKU</th><th>Product</th><th class="num">Imported price</th></tr></thead><tbody>${p.changes.map((x) => `<tr><td class="mono">${esc(x.spn || "")}</td><td class="mono">${esc(x.sku)}</td><td class="name"><div class="t">${esc(x.name)}</div></td><td class="num">${money(x.old_price)} → <b>${money(x.new_price)}</b></td></tr>`).join("")}</tbody></table></div><p class="hint">Showing the first ${p.changes.length} changes.</p>` : ""}
      <label class="check" style="margin-top:10px"><input type="checkbox" id="clear" ${clear ? "checked" : ""}> Clear the imported price of the <b>${fmt(p.will_clear)}</b> products that have one but aren't in this file</label>
      <div class="btnrow end"><button class="btn" id="cancel">Cancel</button><button class="btn primary" id="apply">Apply to ${fmt(p.matched)} products</button></div></div>`;
  };

  // Reading and applying a big download takes a while, so both run on the server as a background job; this only shows
  // how it is going (the same progress bar as the catalog sheet import) and survives leaving the page.
  const busy = (on) => { el.querySelectorAll("#file, #apply, #remap").forEach((x) => (x.disabled = on)); };
  function showJob(j) {
    const box = $("#job");
    if (!box) return;
    busy(j.state === "running");
    if (j.state === "running") {
      const pct = j.total ? Math.min(100, Math.round((j.done / j.total) * 100)) : 0;
      box.innerHTML = `<div class="banner" style="margin-top:16px"><b>${j.kind === "apply" ? "Applying" : "Reading"} ${esc(j.filename || "")}…</b> ${esc(j.stage || "")}${j.total ? ` (${fmt(j.done)} of ${fmt(j.total)})` : j.done ? ` (${fmt(j.done)} rows so far)` : ""}
        <div class="progress" style="margin:8px 0 2px" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>
        <div class="hint">Started by ${esc(j.user || "?")} ${esc(ago(j.started_at))}. You can leave this page; it keeps going.</div></div>`;
    } else if (j.state === "error") {
      box.innerHTML = `<div class="banner bad" style="margin-top:16px"><b>${j.kind === "apply" ? "The download was not applied." : "The file could not be read."}</b> ${esc(j.error || "")}<div class="hint">${esc(j.filename || "")}</div></div>`;
    } else box.innerHTML = "";
  }
  async function watch() {
    if (watching) return;
    watching = true;
    try {
      for (let i = 0; i < 3600 && el.isConnected && $("#job"); i++) {                    // up to about an hour
        let j;
        try { j = await api("/api/wayfair/job"); } catch { await new Promise((r) => setTimeout(r, 3000)); continue; }   // a dropped connection is not the end of the job
        job = j;
        showJob(j);
        if (j.state !== "running") {
          if (j.state === "done" && j.kind === "preview") { preview = j.result; drawPreview(); }
          if (j.state === "done" && j.kind === "apply") {
            toast(`Updated ${fmt(j.result.updated)} products.`);
            preview = null; job = null;
            await mount(el, params, ctx);
          }
          return;
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
    } finally { watching = false; }
  }
  async function upload(mapping) {
    const buf = await file.arrayBuffer();
    const headers = { "X-Filename": encodeURIComponent(file.name) };
    if (mapping) headers["X-Mapping"] = encodeURIComponent(JSON.stringify(mapping));
    try {
      job = await api("/api/wayfair/preview/start", buf, { headers });
      showJob(job);
      watch();
    } catch (e) { toast(e.message, "bad"); }
  }

  el.onchange = (e) => {
    if (e.target.id === "file" && e.target.files[0]) { file = e.target.files[0]; upload(); }
    if (e.target.id === "clear") clear = e.target.checked;
    if (e.target.id === "mfile" && e.target.files[0]) uploadMedia(e.target.files[0]);
  };
  el.onclick = async (e) => {
    const t = e.target;
    const q = t.closest("[data-queue]");
    if (q) return go("catalog", { queue: q.dataset.queue });
    if (t.closest("#fixes")) return download("/api/export/wayfair-fixes.csv");
    if (t.closest("#cancel")) { preview = null; $("#pv").innerHTML = ""; }
    if (t.closest("#mcancel")) { media = null; $("#mpv").innerHTML = ""; }
    if (t.closest("#mapply")) {
      if (!(await confirmBox("Import these images?", `${fmt(media.matched)} products get the images from ${media.filename}, replacing the images they have now. Products not in the file keep theirs.`, "Import"))) return;
      try {
        const r = await api("/api/wayfair/images/apply", { token: media.token });
        toast(`Images imported for ${fmt(r.updated)} products.`);
        media = null;
        await mount(el, params, ctx);
      } catch (err) { toast(err.message, "bad"); }
    }
    if (t.closest("#remap")) {
      const m = {};
      el.querySelectorAll("[data-map]").forEach((s) => (m[s.dataset.map] = s.multiple ? [...s.selectedOptions].map((o) => +o.value) : s.value));
      upload(m);
    }
    if (t.closest("#apply")) {
      if (!(await confirmBox("Apply these prices?", `${fmt(preview.matched)} products get their imported price from this file (their imported inventory doesn't change).${clear && preview.will_clear ? ` ${fmt(preview.will_clear)} products not in the file will have their imported price cleared.` : ""}`, "Apply"))) return;
      try {
        job = await api("/api/wayfair/apply/start", { token: preview.token, clear_missing: clear });
        showJob(job);
        watch();
      } catch (err) { toast(err.message, "bad"); }
    }
  };
  draw();
  try {                                                         // a job that is still running (or a preview waiting for Apply) after leaving the page
    const j = await api("/api/wayfair/job");
    if (j.state === "running") { job = j; showJob(j); watch(); }
    else if (j.state === "done" && j.kind === "preview") { preview = j.result; drawPreview(); }
  } catch { /* not an admin screen */ }
}
