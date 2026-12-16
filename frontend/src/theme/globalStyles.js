// ─── Fonts + Base Styles ─────────────────────────────────────────
if (typeof document !== "undefined" && !document.getElementById("fm-styles")) {
  const link = document.createElement("link")
  link.rel = "stylesheet"
  link.href = "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;600&display=swap"
  document.head.appendChild(link)

  const s = document.createElement("style")
  s.id = "fm-styles"
  s.innerHTML = `
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    html { font-size: 14px; }
    body { font-family: 'Inter', -apple-system, sans-serif; transition: background 0.25s, color 0.25s; }

    @keyframes fadeUp    { from{opacity:0;transform:translateY(10px)} to{opacity:1;transform:translateY(0)} }
    @keyframes fadeIn    { from{opacity:0} to{opacity:1} }
    @keyframes shimmer   { 0%{background-position:-600px 0} 100%{background-position:600px 0} }
    @keyframes ticker    { 0%{transform:translateX(0)} 100%{transform:translateX(-50%)} }
    @keyframes pulse     { 0%,100%{opacity:1} 50%{opacity:0.35} }
    @keyframes bounce3   { 0%,80%,100%{transform:translateY(0)} 40%{transform:translateY(-7px)} }
    @keyframes slideDown { from{opacity:0;transform:translateY(-8px)} to{opacity:1;transform:translateY(0)} }
    @keyframes scaleIn   { from{opacity:0;transform:scale(0.96)} to{opacity:1;transform:scale(1)} }

    .fade-up   { animation: fadeUp  0.3s ease both; }
    .fade-in   { animation: fadeIn  0.2s ease both; }
    .scale-in  { animation: scaleIn 0.2s ease both; }

    ::-webkit-scrollbar { width:4px; height:4px; }
    ::-webkit-scrollbar-track { background:transparent; }
    ::-webkit-scrollbar-thumb { background:#d1d5db; border-radius:4px; }

    input,textarea,button,select { font-family:inherit; }
    button { cursor:pointer; border:none; background:none; }
    input[type=range] { cursor:pointer; }

    .desktop-only { display:flex !important; }
    .mobile-only  { display:none  !important; }
    @media(max-width:768px){
      .desktop-only { display:none  !important; }
      .mobile-only  { display:flex  !important; }
      .two-col   { grid-template-columns:1fr !important; }
      .three-col { grid-template-columns:1fr 1fr !important; }
      .four-col  { grid-template-columns:1fr 1fr !important; }
      .six-col   { grid-template-columns:repeat(3,1fr) !important; }
    }
    @media(max-width:480px){
      .three-col { grid-template-columns:1fr !important; }
      .six-col   { grid-template-columns:repeat(2,1fr) !important; }
    }
  `
  document.head.appendChild(s)
}
