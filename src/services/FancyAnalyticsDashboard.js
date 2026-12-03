'use strict';

function createFancyAnalyticsDashboardHandler() {
  return async function handleFancyAnalyticsDashboard(req, res) {
    if (req.method !== 'GET') {
      res.writeHead(405, {'Content-Type':'text/plain; charset=utf-8','Allow':'GET'});
      res.end('Method Not Allowed');
      return true;
    }
    const html = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Fancy Analytics</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f7f3f5;color:#272127;font-family:Arial,sans-serif}.wrap{max-width:1050px;margin:auto;padding:28px 18px}
h1{margin:0;color:#e90070;font-size:34px}.sub{color:#777;margin:6px 0 24px}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:14px}
.card,.panel{background:#fff;border-radius:16px;padding:20px;box-shadow:0 4px 18px #0000000c}.n{font-size:32px;font-weight:700}.label{font-size:13px;color:#777;margin-top:5px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:14px}.panel h2{font-size:17px;margin:0 0 15px}.row{display:flex;justify-content:space-between;border-bottom:1px solid #eee;padding:10px 0}.row:last-child{border:0}
.badge{background:#fff0f6;color:#c6005d;padding:4px 9px;border-radius:20px;font-weight:700}.history{margin-top:14px}.tablewrap{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:13px}th{text-align:left;color:#777;font-weight:600;padding:10px 8px;border-bottom:1px solid #eee;white-space:nowrap}td{padding:11px 8px;border-bottom:1px solid #f0edf0;vertical-align:top}.headline{min-width:220px;font-weight:600}.muted{color:#888}.status{color:#17834b;font-weight:700}.safe{margin-top:14px;font-size:12px;color:#777}
@media(max-width:650px){.grid{grid-template-columns:1fr}h1{font-size:28px}}
</style></head><body><main class="wrap"><h1>FANCY Analytics</h1><div class="sub">Observation Mode · historial inteligente de contenido</div>
<section class="cards"><div class="card"><div class="n" id="obs">—</div><div class="label">Observaciones</div></div><div class="card"><div class="n" id="pub">—</div><div class="label">Publicaciones reales</div></div><div class="card"><div class="n" id="posts">—</div><div class="label">Posts únicos</div></div></section>
<section class="grid"><div class="panel"><h2>Contenido por familia</h2><div id="families">Cargando…</div></div><div class="panel"><h2>Canales</h2><div id="channels">Cargando…</div></div></section>
<section class="grid"><div class="panel"><h2>Estrategias visuales</h2><div id="strategies">Cargando…</div></div><div class="panel"><h2>Commerce</h2><div class="row"><span>Amazon Creators API</span><span class="badge">Pendiente</span></div><div class="row"><span>Ventas / comisión</span><span>—</span></div></div></section>
<section class="panel history"><h2>Historial de publicaciones · últimos 30 días</h2><div class="tablewrap"><table><thead><tr><th>Fecha</th><th>Tipo</th><th>Categoría</th><th>Titular</th><th>Estrategia</th><th>Canal</th><th>Estado</th><th>Vistas</th><th>Únicos</th><th>Reacciones</th><th>Comentarios</th><th>Compartidos</th><th>Costo</th></tr></thead><tbody id="history"><tr><td colspan="13" class="muted">Cargando historial…</td></tr></tbody></table></div></section>
<div class="safe">Analytics permanece en modo lectura. No modifica publicaciones, scheduler, Visual Engine, Amazon ni decisiones editoriales.</div>
</main><script>
function rows(items,key){return items.length?items.map(x=>'<div class="row"><span>'+String(x[key]||'unknown').replace(/[<>]/g,'')+'</span><strong>'+Number(x.observations||0)+'</strong></div>').join(''):'<div class="row">Sin datos todavía</div>'}
fetch('/test-fancy-analytics-summary',{cache:'no-store'}).then(r=>r.json()).then(d=>{if(!d.ok)throw Error();obs.textContent=d.totals.observations;pub.textContent=d.totals.published;posts.textContent=d.totals.uniquePosts;families.innerHTML=rows(d.byFamily,'family');channels.innerHTML=rows(d.byChannel,'channel');strategies.innerHTML=rows(d.byVisualStrategy,'visual_strategy')}).catch(()=>{document.querySelectorAll('#families,#channels,#strategies').forEach(x=>x.textContent='Datos no disponibles')});
function esc(v){return String(v==null?'—':v).replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]))}
function dateFmt(v){if(!v)return '—';const d=new Date(v);return isNaN(d)?'—':d.toLocaleString('es-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}
const historyBody=document.getElementById('history');\nfetch('/test-fancy-analytics-history?days=30&limit=50',{cache:'no-store'}).then(r=>r.json()).then(d=>{if(!d.ok)throw Error();historyBody.innerHTML=d.items.length?d.items.map(x=>'<tr><td>'+dateFmt(x.observed_at)+'</td><td>'+esc(x.family||x.tipo_editorial)+'</td><td>'+esc(x.category)+'</td><td class="headline">'+esc(x.headline)+'</td><td>'+esc(x.visual_strategy)+'</td><td>'+esc(x.channel)+'</td><td class="status">'+esc(x.publication_status)+'</td><td>'+esc(x.views)+'</td><td>'+esc(x.unique_viewers)+'</td><td>'+esc(x.reactions)+'</td><td>'+esc(x.comments)+'</td><td>'+esc(x.shares)+'</td><td>'+esc(x.production_cost_micros==null?'Pendiente':(Number(x.production_cost_micros)/1000000).toFixed(4)+' USD')+'</td></tr>').join(''):'<tr><td colspan="13" class="muted">Sin publicaciones todavía</td></tr>'}).catch(()=>{historyBody.innerHTML='<tr><td colspan="13" class="muted">Historial no disponible</td></tr>'});
</script></body></html>`;
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'});
    res.end(html);
    return true;
  };
}
module.exports={createFancyAnalyticsDashboardHandler};
