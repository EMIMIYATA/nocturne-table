// Cloudflare Worker: 静的サイト配信 + AI校正 + 許可証メール送信
// 必要なシークレット: ANTHROPIC_API_KEY, RESEND_API_KEY, OPERATOR_EMAIL, FROM_EMAIL
const json=(o,status=200)=>new Response(JSON.stringify(o),{status,headers:{'Content-Type':'application/json'}});

export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (req.method === 'POST' && pathname === '/api/proofread') return proofread(req, env);
    if (req.method === 'POST' && pathname === '/api/permit') return permit(req, env);
    return env.ASSETS.fetch(req);
  }
};

async function proofread(req, env) {
  let b; try { b = await req.json(); } catch { return json({ error: 'bad request' }, 400); }
  const input = { title: String(b.title||'').slice(0,200), desc: String(b.desc||'').slice(0,2000), cancel: String(b.cancel||'').slice(0,300) };
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'claude-haiku-5-5',
      max_tokens: 1200,
      system: 'あなたは日本語の校正者です。料理教室・お菓子教室・ワイン講座の募集文の誤字脱字・文法・不自然な表現・表記ゆれを直し、上品で読みやすい文体に整えてください。事実（日時・金額・人数・固有名詞）は絶対に変更しないこと。誇大表現や医療的効能の断定があれば控えめに直してください。出力はJSONのみ: {"title":"","desc":"","cancel":"","notes":["変更点を短く"]}',
      messages: [{ role: 'user', content: JSON.stringify(input) }]
    })
  });
  if (!r.ok) return json({ error: 'upstream' }, 502);
  const data = await r.json();
  const text = (data.content||[]).map(c=>c.text||'').join('').replace(/```json|```/g,'').trim();
  try { const o = JSON.parse(text); return json({ title:o.title??input.title, desc:o.desc??input.desc, cancel:o.cancel??input.cancel, notes:Array.isArray(o.notes)?o.notes:[] }); }
  catch { return json({ error: 'parse' }, 502); }
}

async function permit(req, env) {
  const fd = await req.formData();
  const file = fd.get('permit');
  if (!file || typeof file === 'string') return json({ error: 'no file' }, 400);
  if (file.size > 5*1024*1024) return json({ error: 'too large' }, 413);
  if (!(file.type === 'application/pdf' || file.type.startsWith('image/'))) return json({ error: 'type' }, 415);
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = ''; for (let i=0;i<bytes.length;i+=0x8000) bin += String.fromCharCode(...bytes.subarray(i,i+0x8000));
  const esc = s => String(s||'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env.FROM_EMAIL, to: [env.OPERATOR_EMAIL],
      subject: `【NOCTURNE TABLE】営業許可証の提出：${String(fd.get('shop')||'').slice(0,80)}`,
      html: `<p>店名：${esc(fd.get('shop'))}<br>エリア：${esc(fd.get('area'))}<br>連絡先：${esc(fd.get('email'))}</p>`,
      reply_to: String(fd.get('email')||''),
      attachments: [{ filename: file.name || 'permit', content: btoa(bin) }]
    })
  });
  return r.ok ? json({ ok: true }) : json({ error: 'mail' }, 502);
}
