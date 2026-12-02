// Back up your Yapp posts. Run this in the browser console on https://creators.yapp.ink/feeds while signed in (Google
// refuses sign-in in automated browsers, so it runs inside your own session). Click the green button. It reads your posts
// from Yapp (published, drafts and scheduled) and downloads yapp-backup-01.zip, -02.zip, ... of about 300 MB each. Each post
// is a folder <date>-<title>-<id>/ with post.md, meta.json and its media. meta.json records the audience (public, members
// or ppv), the tiers that can see it, the price, the dates and the sales. Unzip all of them into the Content folder.
(() => {
  const ZIP_LIMIT = 300e6;
  const API = 'https://api.yapp.ink/api/v1/posts/my/posts';
  const TYPES = ['published', 'draft', 'scheduled'];

  // meta:start (maps one post from Yapp's own post list to what the backup saves)
  const VISIBILITY = { public: 'public', membership_only: 'members', pay_per_view: 'ppv' };
  const decodeText = text => String(text ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&');
  const slugify = text => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'untitled';
  const postMeta = (post, type) => ({
    id: post.uuid,
    title: decodeText(post.content).trim().split('\n')[0] || 'Untitled',
    type,
    visibility: VISIBILITY[post.visibility] || post.visibility,
    tiers: (post.tierMemberships || []).map(tier => decodeText(tier.name)),
    price: post.visibility === 'pay_per_view' ? (post.price ?? null) : null,
    createdAt: post.createdAt,
    scheduledAt: post.scheduledAt || null,
    pinned: !!post.isPinned,
    sales: post.totalSales ?? 0,
    revenue: post.totalRevenue ?? 0
  });
  // a readable folder name, "<date> <Title>" (the same rule as src/hub/library/folderNames.ts; shortcut: two posts with one title on one day share a folder here, the app's own backup adds (2))
  const humanTitle = text => {
    let t = String(text || '').replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Regional_Indicator}️‍⃣]/gu, ' ').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (t.length > 60) { t = t.slice(0, 60); const cut = t.lastIndexOf(' '); if (cut > 30) t = t.slice(0, cut); }
    t = t.trim().replace(/[. ]+$/, '');
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : 'Untitled';
  };
  const folderName = meta => `${String(meta.createdAt).slice(0, 10)} ${humanTitle(meta.title)}`;
  const extensionOf = url => (new URL(url).pathname.match(/\.\w+$/) || ['.bin'])[0];
  // meta:end

  // zip:start (stored, no compression: media is already compressed; shortcut: no zip64, so each zip stays under 4 GB)
  const crcTable = new Uint32Array(256).map((_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  const crc32 = bytes => {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const makeZip = entries => {
    const enc = new TextEncoder();
    const parts = [], central = [];
    let offset = 0;
    for (const { name, data } of entries) {
      const nameBytes = enc.encode(name), crc = crc32(data);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
      local.setUint16(12, 0x21, true); local.setUint32(14, crc, true);
      local.setUint32(18, data.length, true); local.setUint32(22, data.length, true); local.setUint16(26, nameBytes.length, true);
      parts.push(local.buffer, nameBytes, data);
      const entry = new DataView(new ArrayBuffer(46));
      entry.setUint32(0, 0x02014b50, true); entry.setUint16(4, 20, true); entry.setUint16(6, 20, true); entry.setUint16(8, 0x0800, true);
      entry.setUint16(14, 0x21, true); entry.setUint32(16, crc, true);
      entry.setUint32(20, data.length, true); entry.setUint32(24, data.length, true); entry.setUint16(28, nameBytes.length, true);
      entry.setUint32(42, offset, true);
      central.push(entry.buffer, nameBytes);
      offset += 30 + nameBytes.length + data.length;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
    end.setUint32(12, central.reduce((n, b) => n + b.byteLength, 0), true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
  };
  // zip:end

  const save = (blob, filename) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  };

  const button = document.createElement('button');
  button.textContent = 'Back up Yapp posts';
  Object.assign(button.style, { position: 'fixed', top: '16px', right: '16px', zIndex: 99999, padding: '12px 16px', background: '#16a34a', color: '#fff', borderRadius: '8px', fontSize: '16px' });
  document.body.appendChild(button);

  const stop = message => {
    button.textContent = message;
    button.disabled = false;
    console.error(message);
  };

  button.onclick = async () => {
    button.disabled = true;
    try {
      const token = document.cookie.split('; ').find(c => c.startsWith('at='))?.slice(3);
      if (!token) return stop('Sign in to Yapp first');
      const headers = { Authorization: `Bearer ${token}` };

      const posts = [];
      for (const type of TYPES) {
        for (let page = 1, pages = 1; page <= pages; page++) {
          button.textContent = `Reading ${type} posts... ${posts.length}`;
          const res = await fetch(`${API}?page=${page}&limit=50&type=${type}`, { headers });
          if (!res.ok) return stop(`Yapp refused the request (${res.status}). Sign in again.`);
          const { data } = await res.json();
          pages = data.totalPages;
          posts.push(...data.data.map(post => ({ post, type })));
        }
      }

      const text = s => new TextEncoder().encode(s);
      const failed = [];
      let entries = [], size = 0, zipCount = 0;
      const flush = () => {
        if (!entries.length) return;
        save(makeZip(entries), `yapp-backup-${String(++zipCount).padStart(2, '0')}.zip`);
        entries = []; size = 0;
      };

      for (const [index, { post, type }] of posts.entries()) {
        button.textContent = `Saving ${index + 1}/${posts.length}`;
        const meta = postMeta(post, type);
        const folder = folderName(meta);
        const files = [];
        for (const [i, asset] of [...(post.assets || [])].sort((a, b) => a.order - b.order).entries()) {
          try {
            const res = await fetch(asset.url);
            if (!res.ok) throw new Error(res.status);
            const name = `media-${i + 1}${extensionOf(asset.url)}`;
            const data = new Uint8Array(await res.arrayBuffer());
            entries.push({ name: `${folder}/${name}`, data });
            size += data.length;
            files.push(name);
          } catch (e) {
            failed.push(asset.url);
          }
        }
        meta.files = files;
        const audience = `${meta.type}, ${meta.visibility}${meta.tiers.length ? ` (${meta.tiers.join(', ')})` : ''}${meta.price ? `, Rp${meta.price}` : ''}`;
        entries.push({ name: `${folder}/post.md`, data: text(`# ${meta.title}\n\n${audience}\n\n${decodeText(post.content).trim()}\n`) });
        entries.push({ name: `${folder}/meta.json`, data: text(JSON.stringify(meta, null, 2)) });
        if (size > ZIP_LIMIT) flush();
      }
      flush();
      button.textContent = `Done: ${posts.length} posts in ${zipCount} zip(s), ${failed.length} failed downloads`;
      if (failed.length) console.warn('failed downloads (signed links may have expired, run again):', failed);
    } catch (e) {
      stop(`Backup stopped: ${e.message}`);
    }
  };
})();
