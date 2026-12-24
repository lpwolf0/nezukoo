export const BUILDER_HTML = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Bet builder</title>
<style>:root{color-scheme:light dark}body{font:16px system-ui;max-width:34rem;margin:auto;padding:1rem}input,button{font:inherit;padding:.5rem;width:100%;box-sizing:border-box;margin:.25rem 0 .75rem}li{margin:.5rem 0}</style>
<h1>Bet builder</h1>
<label>Total odds<input id="o" type="number" value="5" min="1.2" step="0.1"></label>
<label>Start date (WAT)<input id="s" type="date"></label>
<label>End date (WAT)<input id="e" type="date"></label>
<button id="b">Build slip</button><p id="m" role="status"></p><ol id="l"></ol>
<script>
s.value=e.value=new Date(Date.now()+3600000).toISOString().slice(0,10);
b.onclick=async()=>{b.disabled=true;l.textContent="";m.textContent="Building, this can take a few minutes…";
try{const q=new URLSearchParams(location.search);q.set("odds",o.value);q.set("from",s.value);q.set("to",e.value);
const r=await (await fetch("/api/build?"+q)).json();
if(r.error){m.textContent=r.error.message||r.error;return}
m.textContent=(r.success?"Odds "+r.totalOdds+" · about "+(r.chance*100).toFixed(1)+"% chance · Code "+(r.bookingCode||"none")+". ":"")+r.message;
for(const x of r.legs){const i=document.createElement("li");i.textContent=x.match+" ("+x.kickoff+") — "+x.pick+" @ "+x.odds+(x.statsChecked?"":" · no stats");l.append(i)}
}catch(e){m.textContent="Could not build: "+e.message}finally{b.disabled=false}};
</script>`;
