export const LOGIN_HTML = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sign in: SportyBet tools</title>
<style>
:root{color-scheme:dark;--bg:#0b0d10;--panel:#12161b;--line:#1f262e;--text:#e6e9ed;--muted:#8a94a0;--accent:#5ee0a0}
@media(prefers-color-scheme:light){:root{color-scheme:light;--bg:#f5f7f8;--panel:#fff;--line:#d5dce2;--text:#12161b;--muted:#56616c;--accent:#0f8a55}}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--text);font:15px/1.45 system-ui,sans-serif}
form{width:min(320px,88vw);display:grid;gap:12px}h1{font-size:22px;margin:0}p{margin:0;color:var(--muted)}
label{display:grid;gap:5px}input,button{font:inherit;padding:11px;border-radius:8px;border:1px solid var(--line);background:var(--panel);color:var(--text)}
button{background:var(--accent);color:var(--bg);border:0;font-weight:600;cursor:pointer}
</style>
<form id="f"><h1>SportyBet tools</h1><p>Private. Sign in with your invited email.</p>
<label>Email<input id="e" type="email" autocomplete="username" required></label>
<label>Password<input id="p" type="password" autocomplete="current-password" required></label>
<button>Sign in</button><p id="m" role="alert"></p></form>
<script>
f.onsubmit=async(ev)=>{ev.preventDefault();m.textContent="Signing in…";
try{const r=await fetch("/api/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email:e.value,password:p.value})});
if(r.ok)location.href="/";else m.textContent="Sign-in failed. Check your email and password."}
catch{m.textContent="Could not reach the server. Try again."}};
</script></html>`;
