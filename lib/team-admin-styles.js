export const adminStyles = `
body{background:#f6f8f6;overflow-wrap:anywhere}
.layout{display:grid;grid-template-columns:248px minmax(0,1fr);min-height:100vh}
.rail{background:white;border-right:1px solid #dde4dc;padding:32px 20px;display:flex;flex-direction:column;min-width:0;align-self:start;position:sticky;top:0;height:100vh;overflow:auto}
.rail header,.rail small{padding-inline:12px}
nav .row{display:grid;gap:6px;margin:32px 0;grid-template-columns:1fr}
nav button{background:transparent;color:#405850;display:flex;align-items:center;gap:12px;text-align:left}
nav button:hover{background:#f5f8f6;filter:none}
nav [aria-current],nav [aria-current]:hover{background:#e0efe7;color:#10553f}
svg{width:20px;flex:none;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linejoin:round;stroke-linecap:round}
footer{margin-top:auto;padding:18px 12px 0;border-top:1px solid #dde4dc;display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:space-between}
main{width:min(100%,1040px);padding:clamp(20px,4vw,60px);margin:0 auto;background:none;border:0;min-width:0}
.heading{margin:12px 0 26px}
h1,h2,p{margin:0}
h2{font-size:18px;letter-spacing:-.02em}
p,small{color:#526761;font-size:14px;display:block}
.card{padding:clamp(16px,2.2vw,26px);background:white;border:1px solid #dde5df;border-radius:16px;margin-bottom:16px;box-shadow:0 2px 4px #173c2904}
.card:not(.row,.list)>*+*{margin-top:16px}
.stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
.stats .card{display:flex;flex-direction:column;justify-content:space-between}
.stats b{display:block;font-size:32px;line-height:1.1}
.stats .card:first-child{background:#145644;color:white}
.stats .card:first-child small{color:#dcf4e8}
.narrow{max-width:540px}
.narrow form{display:grid;grid-template-columns:1fr;gap:18px}
.narrow button{justify-self:start}
.row>*{min-width:0;max-width:100%}
button{padding:10px 16px;font-size:15px;min-height:44px;max-width:100%}
.danger{color:#992e23;background:#fff2ed}
:focus-visible{outline:3px solid #337aab;outline-offset:2px}
.list{padding-block:4px}
.list p{padding:20px 0}
.entry{display:grid;align-items:center;grid-template-columns:minmax(0,1fr) 23% 16% auto;gap:14px;padding:18px 0;font-size:15px}
.entry+.entry{border-top:1px solid #e4ebe6}
.state{justify-self:start;border-radius:12px;padding:4px 10px;background:#f5eee6;color:#805024;font-size:13px;font-weight:600}
.on{background:#e5f5ec;color:#126042}
.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;align-items:end}
label{margin:0;min-width:0;flex:1 1 200px}
input,select,textarea{display:block;width:100%;min-width:0;background:#fafbf9;color:#18342e;margin-top:5px;font-size:16px;min-height:46px;padding:9px 12px}
textarea{resize:vertical}
input[type=checkbox]{min-height:0;margin:0;accent-color:#145644}
.bottom,.card form.row{align-items:flex-end}
.actions{justify-content:flex-end}
@media(max-width:960px){
  .layout{display:block}
  .rail{position:static;height:auto;display:grid;grid-template-columns:1fr auto;padding:14px 20px;gap:12px;border:0;border-bottom:1px solid #dde4dc}
  .rail small,footer strong{display:none}
  .rail header,footer{padding:0}
  footer{grid-area:1/2;border:0}
  nav{grid-column:1/-1}
  nav .row{margin:0;grid-template-columns:repeat(4,minmax(0,1fr))}
  nav button{justify-content:center;padding:8px;gap:6px}
}
@media(max-width:720px){
  nav .row,.entry{grid-template-columns:repeat(2,minmax(0,1fr))}
  .entry>*:nth-child(even){justify-self:end}
  .stats,.grid{grid-template-columns:minmax(0,1fr);gap:0}
  .grid{gap:14px}
  .stats .card{flex-direction:row;align-items:center;gap:10px;margin-bottom:10px}
  .stats b{margin:0!important;font-size:24px}
  nav button{font-size:14px;padding:6px 2px}
  .rail,main{padding:14px}
  h1{font-size:26px}
  .heading{margin-bottom:18px}
  .actions button{width:100%}
}
`;
