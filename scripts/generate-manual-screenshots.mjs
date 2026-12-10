import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const projectRoot = path.resolve(import.meta.dirname, '..');
const outDir = path.join(projectRoot, 'scripts', 'manual', 'images');
const playwrightPath = path.join(projectRoot, 'node_modules', 'playwright');
const { chromium } = require(playwrightPath);

fs.mkdirSync(outDir, { recursive: true });

const BASE_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;600;700;800&display=swap');
:root {
  --navy: #002169;
  --navy-dark: #1F2A44;
  --magenta: #CF095E;
  --petrol: #004876;
  --plum: #5E3654;
  --burgundy: #9B4956;
  --charcoal: #222222;
  --dark-grey: #353740;
  --mid-grey: #666666;
  --off-white: #F8F7F7;
  --border: #DDDDDD;
  --bg-input: #F4F4F6;
  --success: #1A7A4A;
  --danger: #D40000;
  --warning: #D97706;
}
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: #ECEEF3;
  font-family: 'Montserrat', 'Segoe UI', Helvetica, Arial, sans-serif;
  color: var(--charcoal);
  -webkit-font-smoothing: antialiased;
}
.canvas {
  width: 1080px;
  padding: 16px;
  background: linear-gradient(180deg, #F3F4F7 0%, #EAEDF3 100%);
  position: relative;
}
.win {
  background: var(--off-white);
  border: 1px solid #CFD4DF;
  border-radius: 10px;
  overflow: hidden;
  box-shadow: 0 10px 28px rgba(0, 33, 105, 0.10);
}
.win-bar {
  height: 26px;
  background: #1F2A44;
  color: rgba(255,255,255,0.85);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 12px;
  font-size: 10px;
  font-weight: 600;
}
.dots { display: flex; gap: 5px; }
.dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  font-weight: 700;
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  padding: 6px 12px;
  border-radius: 0px;
  border: none;
}
.btn-navy { background: var(--navy); color: #fff; }
.btn-mag { background: var(--magenta); color: #fff; }
.btn-out { background: #fff; color: var(--navy); border: 1.5px solid var(--navy); }
.btn-ghost { background: #fff; color: var(--charcoal); border: 1px solid var(--border); }
.card {
  background: #fff;
  border: 1px solid #E2E4EA;
  border-radius: 10px;
  box-shadow: 4px 4px 14px rgba(0,0,0,0.06);
  overflow: hidden;
}
.badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 4px;
  font-size: 9.5px;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.03em;
}
.b-navy { background: #E6ECF8; color: #002169; border: 1px solid #C2D0EC; }
.b-petrol { background: #E3F0F8; color: #004876; border: 1px solid #B6D3E6; }
.b-plum { background: #F3EBF1; color: #5E3654; border: 1px solid #D7BED0; }
.b-mag { background: #FCE7F1; color: #CF095E; border: 1px solid #F3B6D2; }
.b-ok { background: #E6F6ED; color: #1A7A4A; border: 1px solid #B0E0C6; }
.b-warn { background: #FEF3C7; color: #92400E; border: 1px solid #FCD34D; }
.b-danger { background: #FEE2E2; color: #D40000; border: 1px solid #FCA5A5; }
.b-grey { background: #F0F1F4; color: #353740; border: 1px solid #D8DBE2; }
.avatar {
  width: 22px; height: 22px; border-radius: 50%;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 9px; font-weight: 800; color: #fff; flex-shrink: 0;
}
.pin {
  position: absolute;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: #CF095E;
  color: #FFFFFF;
  font-size: 12px;
  font-weight: 800;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 2px solid #FFFFFF;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.35);
  z-index: 50;
}
.pin.p-navy { background: #002169; }
.input-mock {
  background: var(--bg-input);
  border: 1px solid var(--border);
  padding: 7px 10px;
  font-size: 11px;
  color: var(--charcoal);
  font-weight: 600;
}
.label-mock {
  font-size: 9.5px;
  font-weight: 800;
  text-transform: uppercase;
  color: var(--mid-grey);
  margin-bottom: 4px;
  display: block;
}
.phone-shell {
  width: 258px;
  background: #1B2233;
  border-radius: 24px;
  padding: 8px;
  box-shadow: 0 12px 26px rgba(0, 0, 0, 0.22);
}
.phone-screen {
  background: var(--off-white);
  border-radius: 17px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  height: 100%;
}
`;

const SHOT_DEFS = [
  {
    file: '01_navegacion_desktop_mobile.png',
    html: `
    <div class="canvas" style="display:grid; grid-template-columns: 1fr 264px; gap: 16px; align-items: stretch;">
      <div class="win" style="position:relative; display:flex; flex-direction:column;">
        <div class="win-bar">
          <div class="dots"><span class="dot" style="background:#EA7267"></span><span class="dot" style="background:#F59E0B"></span><span class="dot" style="background:#1A7A4A"></span></div>
          <span>VistaSatPRO — Vista Escritorio (Menú Lateral Agrupado)</span>
          <span>100%</span>
        </div>
        <div style="display:flex; flex:1; min-height:400px;">
          <!-- Sidebar -->
          <div style="width:205px; background:#002169; color:#fff; padding:12px 10px; display:flex; flex-direction:column; justify-content:space-between; position:relative;">
            <div>
              <div style="font-size:15px; font-weight:800; padding-bottom:8px; border-bottom:1px solid rgba(255,255,255,0.12); margin-bottom:8px;">
                Vista<span style="color:#CF095E;">Sat</span>PRO
              </div>
              <div style="background:rgba(255,255,255,0.10); border:1px solid rgba(255,255,255,0.16); padding:6px 8px; font-size:10px; display:flex; justify-content:space-between; margin-bottom:10px;">
                <span>🔍 Buscar en todo...</span><span style="background:rgba(0,0,0,0.3); padding:1px 4px; font-size:9px;">Ctrl+K</span>
              </div>
              <div style="font-size:8.5px; font-weight:800; letter-spacing:0.12em; color:rgba(255,255,255,0.5); text-transform:uppercase; padding:4px 6px;">OPERATIVA</div>
              <div style="background:rgba(255,255,255,0.16); border-left:3px solid #CF095E; padding:6px 8px; font-size:11px; font-weight:700; margin-bottom:2px;">🏠 Panel General</div>
              <div style="padding:5px 8px; font-size:10.5px; color:rgba(255,255,255,0.82);">📋 Todas las Tareas</div>
              <div style="padding:5px 8px; font-size:10.5px; color:rgba(255,255,255,0.82);">🗓 Instalaciones/Montajes</div>
              <div style="padding:5px 8px; font-size:10.5px; color:rgba(255,255,255,0.82);">📅 Calendario</div>
              <div style="padding:5px 8px; font-size:10.5px; color:rgba(255,255,255,0.82);">➕ Nueva Tarea</div>
              <div style="font-size:8.5px; font-weight:800; letter-spacing:0.12em; color:rgba(255,255,255,0.5); text-transform:uppercase; padding:8px 6px 3px 6px; border-top:1px solid rgba(255,255,255,0.12); margin-top:5px;">GESTIÓN</div>
              <div style="padding:5px 8px; font-size:10.5px; color:rgba(255,255,255,0.82);">🏢 Clientes</div>
              <div style="padding:5px 8px; font-size:10.5px; color:rgba(255,255,255,0.82);">📦 Productos / Servicios</div>
              <div style="padding:5px 8px; font-size:10.5px; color:rgba(255,255,255,0.82);">👥 Equipo y Roles</div>
              <div style="padding:5px 8px; font-size:10.5px; color:rgba(255,255,255,0.82);">📊 Informes</div>
              <div style="font-size:8.5px; font-weight:800; letter-spacing:0.12em; color:rgba(255,255,255,0.5); text-transform:uppercase; padding:8px 6px 3px 6px; border-top:1px solid rgba(255,255,255,0.12); margin-top:5px;">CUENTA</div>
              <div style="padding:5px 8px; font-size:10.5px; color:#fff; display:flex; justify-content:space-between; align-items:center;">
                <span>🔔 Notificaciones</span><span style="background:#CF095E; border-radius:99px; padding:1px 6px; font-size:9px; font-weight:800;">3</span>
              </div>
              <div style="padding:5px 8px; font-size:10.5px; color:rgba(255,255,255,0.82);">👤 Mi Perfil (Manual)</div>
            </div>
            <div style="border-top:1px solid rgba(255,255,255,0.12); padding-top:8px; display:flex; align-items:center; gap:7px;">
              <span class="avatar" style="background:#5E3654; border:1px solid rgba(255,255,255,0.35);">LN</span>
              <div style="font-size:10px; line-height:1.25;"><strong>Laura Navarro</strong><br/><span style="color:rgba(255,255,255,0.65); font-size:9px;">Administrador</span></div>
            </div>
            <div class="pin" style="top:96px; right:-10px;">1</div>
          </div>
          <!-- Main topbar + body -->
          <div style="flex:1; display:flex; flex-direction:column;">
            <div style="height:48px; background:#fff; border-bottom:1px solid #DDDDDD; padding:0 14px; display:flex; align-items:center; justify-content:space-between; gap:10px; position:relative;">
              <div style="flex:1; background:#F8F7F7; border:1px solid #DDDDDD; border-radius:8px; padding:6px 10px; font-size:10.5px; color:#666; display:flex; justify-content:space-between;">
                <span>🔍 Buscar partes, albarán CRM, S/N, productos o clientes...</span>
                <kbd style="background:#fff; border:1px solid #ccc; padding:0 4px; font-size:9px;">Ctrl+K</kbd>
              </div>
              <div style="display:inline-flex; background:#F8F7F7; border:1px solid #DDDDDD; border-radius:4px; padding:2px; gap:2px; position:relative;">
                <span style="background:#002169; color:#fff; padding:4px 8px; font-size:10px; font-weight:700;">Global</span>
                <span style="background:#5E3654; color:#fff; padding:4px 8px; font-size:10px; font-weight:700; opacity:0.85;">Tech</span>
                <span style="background:#004876; color:#fff; padding:4px 8px; font-size:10px; font-weight:700; opacity:0.85;">Project</span>
              </div>
              <div style="display:flex; align-items:center; gap:6px; font-size:10.5px; font-weight:600; color:#666;">
                <span class="avatar" style="background:#5E3654;">LN</span> Laura Navarro
              </div>
              <div class="pin" style="top:34px; left:240px;">2</div>
              <div class="pin p-navy" style="top:34px; right:148px;">3</div>
            </div>
            <div style="padding:14px; flex:1; display:flex; flex-direction:column; gap:10px;">
              <div style="background:linear-gradient(90deg,#002169,#004876); color:#fff; border-radius:10px; padding:14px 16px;">
                <span class="badge" style="background:#CF095E; color:#fff;">CENTRO DE CONTROL SAT · GLOBAL (TECH + PROJECT)</span>
                <div style="font-size:17px; font-weight:800; margin-top:5px;">Hola, Laura Navarro</div>
                <div style="font-size:11px; color:rgba(255,255,255,0.82); margin-top:2px;">14 partes activos · 5 instalaciones/montajes programados · SLA al día</div>
              </div>
              <div class="card" style="padding:12px; display:grid; grid-template-columns:1fr 1fr; gap:10px;">
                <div style="background:#F5EFF4; border-left:4px solid #5E3654; padding:8px 10px;">
                  <strong style="color:#5E3654; font-size:11px;">División Tech (#5E3654)</strong>
                  <div style="font-size:10px; color:#353740; margin-top:2px;">Instalaciones · Incidencias RMA · Incidencias CXC · Tareas</div>
                </div>
                <div style="background:#E3F0F8; border-left:4px solid #004876; padding:8px 10px;">
                  <strong style="color:#004876; font-size:11px;">División Project (#004876)</strong>
                  <div style="font-size:10px; color:#353740; margin-top:2px;">Montajes y Tareas generales (sin acceso a RMA/CXC)</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Smartphone view -->
      <div class="phone-shell" style="position:relative;">
        <div class="phone-screen" style="justify-content:space-between;">
          <div>
            <div style="background:#002169; color:#fff; padding:10px 11px; display:flex; justify-content:space-between; align-items:center;">
              <strong style="font-size:13px;">Vista<span style="color:#CF095E;">Sat</span>PRO</strong>
              <div style="display:flex; gap:6px; align-items:center; font-size:10px;">
                <span style="background:rgba(255,255,255,0.16); padding:3px 7px; border-radius:99px;">🔍 Buscar</span>
                <span>🔔<sup style="background:#CF095E; padding:0 4px; border-radius:99px; font-size:8px;">3</sup></span>
              </div>
            </div>
            <div style="background:#fff; border-bottom:1px solid #ddd; padding:5px 8px; display:flex; justify-content:space-between; align-items:center; font-size:9px;">
              <strong style="color:#666;">ÁMBITO</strong>
              <span><strong style="background:#002169;color:#fff;padding:2px 5px;">Global</strong> <span style="padding:2px 4px;color:#5E3654;font-weight:700;">Tech</span> <span style="padding:2px 4px;color:#004876;font-weight:700;">Project</span></span>
            </div>
            <div style="padding:9px; display:flex; flex-direction:column; gap:7px;">
              <div class="card" style="padding:8px; border-left:4px solid #002169;">
                <div style="font-size:9px; font-weight:800; color:#002169;">VS-2026-0041 · <span style="color:#5E3654;">TECH</span></div>
                <div style="font-size:11px; font-weight:800;">Clínica San Lucas</div>
                <div style="font-size:9.5px; color:#666;">Revisión impresora planta 2</div>
              </div>
              <div style="background:#fff; border:1px solid #ddd; border-radius:10px; padding:8px; font-size:9.5px;">
                <strong style="color:#002169;">Menú «Más» en móvil:</strong>
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:4px; margin-top:5px;">
                  <div style="background:#F8F7F7; border:1px solid #ddd; padding:4px; font-weight:700;">📅 Calendario</div>
                  <div style="background:#F8F7F7; border:1px solid #ddd; padding:4px; font-weight:700;">🏢 Clientes</div>
                  <div style="background:#F8F7F7; border:1px solid #ddd; padding:4px; font-weight:700;">📦 Productos</div>
                  <div style="background:#F8F7F7; border:1px solid #ddd; padding:4px; font-weight:700;">👤 Mi Perfil</div>
                </div>
              </div>
            </div>
          </div>
          <div style="background:#fff; border-top:1px solid #ddd; padding:6px 4px; display:grid; grid-template-columns:repeat(5,1fr); text-align:center; font-size:9px; font-weight:700; position:relative;">
            <div style="color:#002169; border-top:2px solid #CF095E; padding-top:2px;">🏠<br/>Inicio</div>
            <div style="color:#666; padding-top:2px;">📋<br/>Tareas</div>
            <div style="color:#666; padding-top:2px;">➕<br/>Nueva</div>
            <div style="color:#666; padding-top:2px;">🗓<br/>Inst.</div>
            <div style="color:#CF095E; padding-top:2px;">☰<br/>Más</div>
            <div class="pin" style="top:-18px; right:8px;">4</div>
          </div>
        </div>
        <div class="pin p-navy" style="top:138px; right:-8px;">5</div>
      </div>
    </div>`
  },
  {
    file: '02_dashboard_kpis.png',
    html: `
    <div class="canvas">
      <div class="win" style="position:relative;">
        <div class="win-bar">
          <div class="dots"><span class="dot" style="background:#EA7267"></span><span class="dot" style="background:#F59E0B"></span><span class="dot" style="background:#1A7A4A"></span></div>
          <span>Panel General (/dashboard) — Vista Operativa</span>
          <span>VistaSatPRO</span>
        </div>
        <div style="padding:14px; display:flex; flex-direction:column; gap:12px;">
          <!-- Hero -->
          <div style="background:linear-gradient(90deg,#002169,#004876); color:#fff; border-radius:10px; padding:13px 16px; display:flex; justify-content:space-between; align-items:center; position:relative;">
            <div>
              <span class="badge" style="background:#CF095E; color:#fff;">CENTRO DE CONTROL SAT · TECH</span>
              <div style="font-size:18px; font-weight:800; margin-top:4px;">Hola, Laura Navarro</div>
              <div style="font-size:11px; color:rgba(255,255,255,0.85);">12 partes activos · 4 inst. programadas · SLA al día</div>
            </div>
            <div style="display:flex; gap:7px;">
              <span class="btn" style="background:rgba(207,9,94,0.3); border:1px solid #CF095E; color:#fff;">🔔 Notificaciones (2)</span>
              <span class="btn" style="background:transparent; border:1px solid rgba(255,255,255,0.5); color:#fff;">📊 Informes</span>
              <span class="btn btn-mag">➕ Nueva Tarea</span>
            </div>
            <div class="pin" style="top:8px; right:8px;">1</div>
          </div>

          <!-- 5 KPIs -->
          <div style="display:grid; grid-template-columns:repeat(5,1fr); gap:10px; position:relative;">
            <div class="card" style="padding:10px;">
              <div style="display:flex; justify-content:space-between;"><span style="background:#004876;color:#fff;padding:4px 6px;border-radius:4px;font-size:11px;">🕒</span><span class="badge b-grey">Ver ⌄</span></div>
              <div style="font-size:21px; font-weight:800; margin-top:8px;">5</div>
              <div style="font-size:11px; font-weight:700;">Pendientes</div>
              <div style="font-size:9.5px; color:#666;">Por iniciar</div>
            </div>
            <div class="card" style="padding:10px; border:2px solid #002169;">
              <div style="display:flex; justify-content:space-between;"><span style="background:#002169;color:#fff;padding:4px 6px;border-radius:4px;font-size:11px;">🔧</span><span class="badge" style="background:#002169;color:#fff;">Activo ⌃</span></div>
              <div style="font-size:21px; font-weight:800; margin-top:8px;">7</div>
              <div style="font-size:11px; font-weight:700;">En Proceso</div>
              <div style="font-size:9.5px; color:#666;">Actualmente en curso</div>
            </div>
            <div class="card" style="padding:10px;">
              <div style="display:flex; justify-content:space-between;"><span style="background:#CF095E;color:#fff;padding:4px 6px;border-radius:4px;font-size:11px;">⚠</span><span class="badge b-grey">Ver ⌄</span></div>
              <div style="font-size:21px; font-weight:800; margin-top:8px;">3</div>
              <div style="font-size:11px; font-weight:700;">Urgentes / Alta</div>
              <div style="font-size:9.5px; color:#666;">Prioridad crítica y alta</div>
            </div>
            <div class="card" style="padding:10px;">
              <div style="display:flex; justify-content:space-between;"><span style="background:#1A7A4A;color:#fff;padding:4px 6px;border-radius:4px;font-size:11px;">🛡</span><span class="badge b-grey">Ver ⌄</span></div>
              <div style="font-size:21px; font-weight:800; margin-top:8px;">1</div>
              <div style="font-size:11px; font-weight:700;">SLA en Riesgo</div>
              <div style="font-size:9.5px; color:#666;">92% en plazo</div>
              <div style="height:5px; background:#F0F1F4; border-radius:99px; margin-top:5px; overflow:hidden;"><div style="width:92%; height:100%; background:#1A7A4A;"></div></div>
            </div>
            <div class="card" style="padding:10px;">
              <div style="display:flex; justify-content:space-between;"><span style="background:#1A7A4A;color:#fff;padding:4px 6px;border-radius:4px;font-size:11px;">✓</span><span class="badge b-grey">Ver ⌄</span></div>
              <div style="font-size:21px; font-weight:800; margin-top:8px;">48</div>
              <div style="font-size:11px; font-weight:700;">Completadas</div>
              <div style="font-size:9.5px; color:#666;">Cierre 80% · Ø 4,2 h</div>
              <div style="height:5px; background:#F0F1F4; border-radius:99px; margin-top:5px; overflow:hidden;"><div style="width:80%; height:100%; background:#1A7A4A;"></div></div>
            </div>
            <div class="pin" style="top:-10px; left:240px;">2</div>
            <div class="pin p-navy" style="bottom:-8px; right:18px;">3</div>
          </div>

          <!-- Open list cards -->
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:12px; position:relative;">
            <div class="card" style="border-left:5px solid #D97706;">
              <div style="padding:11px 13px;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                  <div style="display:flex; gap:5px; align-items:center;">
                    <strong style="font-size:11px; color:#002169;">VS-2026-0045</strong>
                    <span class="badge b-plum">TECH</span>
                    <span class="badge b-mag">• CXC</span>
                  </div>
                  <span class="badge b-danger">• URGENTE</span>
                </div>
                <div style="font-size:14px; font-weight:700; margin-top:4px;">Clínica San Lucas</div>
                <div style="font-size:10.5px; color:#004876; font-weight:600; margin-top:2px;">🔧 Ricoh IM C3500 · S/N 3049-AB</div>
                <div style="display:flex; justify-content:space-between; align-items:center; margin-top:8px; padding-top:7px; border-top:1px solid #eee; font-size:10.5px;">
                  <div><span class="badge b-warn">• EN PROCESO</span> <span style="color:#666;">Hoy · 10/12</span></div>
                  <div style="display:flex; align-items:center; gap:5px; color:#666;"><span class="avatar" style="background:#5E3654;">FE</span> Felipe ›</div>
                </div>
              </div>
              <div style="display:grid; grid-template-columns:1fr 1fr; background:#F8F7F7; border-top:1px solid #eee; font-size:10.5px; font-weight:700; color:#002169; text-align:center;">
                <div style="padding:7px; border-right:1px solid #eee;">📍 Abrir Maps</div>
                <div style="padding:7px;">📞 Llamar</div>
              </div>
            </div>

            <div class="card" style="border-left:5px solid #002169;">
              <div style="padding:11px 13px;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                  <div style="display:flex; gap:5px; align-items:center;">
                    <strong style="font-size:11px; color:#002169;">VS-2026-0046</strong>
                    <span class="badge b-petrol">PROJECT</span>
                    <span class="badge b-petrol">• MONTAJE</span>
                  </div>
                  <span class="badge b-mag">• ALTA</span>
                </div>
                <div style="font-size:14px; font-weight:700; margin-top:4px;">Colegio Miramar</div>
                <div style="font-size:10.5px; color:#004876; font-weight:600; margin-top:2px;">📅 Acordada: 14–16 dic · 09:00</div>
                <div style="display:flex; justify-content:space-between; align-items:center; margin-top:8px; padding-top:7px; border-top:1px solid #eee; font-size:10.5px;">
                  <div><span class="badge b-navy">• PENDIENTE</span> <span style="color:#666;">Hace 2 días</span></div>
                  <div style="display:flex; align-items:center; gap:5px; color:#666;"><span class="avatar" style="background:#004876;">CR</span> Carlos Ruiz ›</div>
                </div>
              </div>
              <div style="display:grid; grid-template-columns:1fr 1fr; background:#F8F7F7; border-top:1px solid #eee; font-size:10.5px; font-weight:700; color:#002169; text-align:center;">
                <div style="padding:7px; border-right:1px solid #eee;">📍 Abrir Maps</div>
                <div style="padding:7px;">📞 Llamar</div>
              </div>
            </div>
            <div class="pin" style="bottom:6px; left:220px;">4</div>
          </div>
        </div>
      </div>
    </div>`
  },
  {
    file: '03_busqueda_ctrlk.png',
    html: `
    <div class="canvas">
      <div class="win" style="background:rgba(34,34,34,0.82); padding:20px 70px;">
        <div class="card" style="box-shadow:0 16px 40px rgba(0,0,0,0.35); position:relative;">
          <div style="padding:12px 15px; border-bottom:1px solid #DDDDDD; display:flex; align-items:center; gap:10px; background:#fff;">
            <span style="color:#CF095E; font-size:15px;">🔍</span>
            <span style="font-size:13px; font-weight:600; color:#222; flex:1;">ALB-2026-04</span>
            <span class="badge b-grey">ESC PARA CERRAR</span>
          </div>
          <div style="background:#F8F7F7; padding:7px 14px; border-bottom:1px solid #DDDDDD; display:flex; gap:6px; flex-wrap:wrap;">
            <span class="badge" style="background:#002169;color:#fff;">Todo (6)</span>
            <span class="badge b-grey">Partes (2)</span>
            <span class="badge b-grey">Albaranes / Notas (2)</span>
            <span class="badge b-grey">Productos (1)</span>
            <span class="badge b-grey">Clientes (1)</span>
            <span class="badge b-danger">Papelera (0)</span>
          </div>
          <div style="padding:12px 14px; display:flex; flex-direction:column; gap:8px; background:#fff;">
            <div style="border:1px solid #E5E7EB; border-left:4px solid #004876; padding:9px 11px; display:flex; justify-content:space-between; align-items:center;">
              <div>
                <div style="font-size:11px; font-weight:800; color:#002169;">VS-2026-0041 · Colegio Miramar <span class="badge b-petrol">PROJECT · MONTAJE</span></div>
                <div style="font-size:10.5px; color:#353740; margin-top:2px;">Albarán cotejado: <mark style="background:#FCE7F1; color:#CF095E; font-weight:700; padding:0 3px;">ALB-2026-0412</mark> · Panel interactivo 75"</div>
              </div>
              <span class="btn btn-navy" style="padding:4px 9px; font-size:10px;">Abrir ›</span>
            </div>
            <div style="border:1px solid #E5E7EB; border-left:4px solid #CF095E; padding:9px 11px; display:flex; justify-content:space-between; align-items:center;">
              <div>
                <div style="font-size:11px; font-weight:800; color:#002169;">VS-2026-0038 · Clínica San Lucas <span class="badge b-mag">CXC</span></div>
                <div style="font-size:10.5px; color:#353740; margin-top:2px;">Albarán CRM: <mark style="background:#FCE7F1; color:#CF095E; font-weight:700; padding:0 3px;">ALB-2026-0409</mark> · Fusor unidad imagen</div>
              </div>
              <span class="btn btn-navy" style="padding:4px 9px; font-size:10px;">Abrir ›</span>
            </div>
            <div style="border:1px solid #E5E7EB; padding:8px 11px; background:#F8F7F7; font-size:10.5px; color:#666;">
              💡 También busca por código <strong>VS-2026-XXXX</strong>, nº de serie (<strong>S/N</strong>), notas técnicas, productos del catálogo o clientes.
            </div>
          </div>
          <div class="pin" style="top:10px; right:135px;">1</div>
          <div class="pin p-navy" style="top:48px; left:285px;">2</div>
        </div>
      </div>
    </div>`
  },
  {
    file: '04_clientes_alta.png',
    html: `
    <div class="canvas">
      <div class="win" style="position:relative;">
        <div class="win-bar">
          <div class="dots"><span class="dot" style="background:#EA7267"></span><span class="dot" style="background:#F59E0B"></span><span class="dot" style="background:#1A7A4A"></span></div>
          <span>Clientes (/customers) y Alta Rápida en Parte</span>
          <span>VistaSatPRO</span>
        </div>
        <div style="padding:14px; display:grid; grid-template-columns:1.15fr 0.85fr; gap:14px;">
          <!-- Left: Modal Nuevo Cliente -->
          <div class="card" style="position:relative;">
            <div style="background:#002169; color:#fff; padding:10px 14px; display:flex; justify-content:space-between; align-items:center;">
              <strong style="font-size:13px;">Nuevo Cliente (/customers → + Nuevo Cliente)</strong>
              <span>✕</span>
            </div>
            <div style="padding:12px 14px; display:flex; flex-direction:column; gap:8px;">
              <div>
                <span class="label-mock" style="color:#002169;">Nombre / Razón Social * (Obligatorio)</span>
                <div class="input-mock" style="border-color:#002169; background:#fff;">Clínica San Lucas S.L.</div>
              </div>
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
                <div><span class="label-mock">CIF / NIF</span><div class="input-mock">B-21004512</div></div>
                <div><span class="label-mock">Persona de contacto</span><div class="input-mock">Ana Morales</div></div>
              </div>
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
                <div><span class="label-mock">Teléfono (habilita Llamar)</span><div class="input-mock">959 123 456</div></div>
                <div><span class="label-mock">Email</span><div class="input-mock">sat@clinicasanlucas.es</div></div>
              </div>
              <div style="display:grid; grid-template-columns:2fr 1fr; gap:8px;">
                <div><span class="label-mock">Dirección (habilita Maps)</span><div class="input-mock">Av. Andalucía, 42</div></div>
                <div><span class="label-mock">Ciudad / C.P.</span><div class="input-mock">Huelva · 21004</div></div>
              </div>
              <div>
                <span class="label-mock">Notas internas de acceso</span>
                <div class="input-mock">Recepción planta baja · Horario 08:30–14:00</div>
              </div>
              <div style="display:flex; justify-content:flex-end; gap:8px; margin-top:4px;">
                <span class="btn btn-out">Cancelar</span>
                <span class="btn btn-mag">Guardar Cliente</span>
              </div>
            </div>
            <div class="pin" style="top:54px; right:14px;">1</div>
            <div class="pin p-navy" style="bottom:14px; right:148px;">2</div>
          </div>

          <!-- Right: Alta rápida en Nueva Tarea -->
          <div style="display:flex; flex-direction:column; gap:10px;">
            <div class="card" style="padding:12px 14px; border-left:4px solid #CF095E; position:relative;">
              <div style="font-size:12px; font-weight:800; color:#002169; margin-bottom:6px;">
                Vía 2 · Alta automática al abrir Nueva Tarea
              </div>
              <span class="label-mock">Cliente *</span>
              <div class="input-mock" style="background:#fff; border-color:#CF095E; margin-bottom:8px;">
                — Sin seleccionar (crear nuevo cliente manualmente) — ⌄
              </div>
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:7px; margin-bottom:8px;">
                <div><span class="label-mock">Nombre cliente nuevo *</span><div class="input-mock">Academia Sur S.L.</div></div>
                <div><span class="label-mock">CIF / NIF</span><div class="input-mock">B-41990011</div></div>
              </div>
              <div style="background:#ECFDF5; border-left:3px solid #1A7A4A; padding:7px 9px; font-size:10px; color:#0F3B24;">
                <strong>✓ Guardado automático:</strong> Al pulsar <em>Crear Tarea</em>, <strong>Academia Sur S.L.</strong> se crea solo en el directorio de Clientes para próximos partes.
              </div>
              <div class="pin" style="top:10px; right:10px;">3</div>
            </div>

            <div class="card" style="padding:11px 14px;">
              <div style="font-size:11px; font-weight:800; color:#002169; margin-bottom:4px;">Permisos de Clientes</div>
              <div style="font-size:10px; color:#353740; line-height:1.45;">
                • <strong>Técnicos:</strong> Pueden consultar todos los clientes y dar de alta clientes nuevos desde aquí o desde Nueva Tarea.<br/>
                • <strong>Coordinadores / Admin:</strong> Además pueden editar fichas existentes o desactivar clientes.
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>`
  },
  {
    file: '05_nueva_tarea_paso1.png',
    html: `
    <div class="canvas">
      <div class="win">
        <div class="win-bar">
          <div class="dots"><span class="dot" style="background:#EA7267"></span><span class="dot" style="background:#F59E0B"></span><span class="dot" style="background:#1A7A4A"></span></div>
          <span>Asistente Nueva Tarea (/tasks/new) — Paso 1 de 3</span>
          <span>VistaSatPRO</span>
        </div>
        <div style="padding:14px 40px; display:flex; flex-direction:column; gap:10px;">
          <!-- Stepper -->
          <div class="card" style="padding:10px 18px; display:grid; grid-template-columns:repeat(3,1fr); text-align:center; position:relative;">
            <div>
              <span style="display:inline-flex;width:24px;height:24px;border-radius:50%;background:#CF095E;color:#fff;font-weight:800;font-size:11px;align-items:center;justify-content:center;">1</span>
              <div style="font-size:11px; font-weight:800; color:#002169; margin-top:3px;">Tipo y Cliente</div>
            </div>
            <div>
              <span style="display:inline-flex;width:24px;height:24px;border-radius:50%;background:#F8F7F7;border:1px solid #ddd;color:#666;font-weight:800;font-size:11px;align-items:center;justify-content:center;">2</span>
              <div style="font-size:11px; font-weight:600; color:#666; margin-top:3px;">Datos del Parte</div>
            </div>
            <div>
              <span style="display:inline-flex;width:24px;height:24px;border-radius:50%;background:#F8F7F7;border:1px solid #ddd;color:#666;font-weight:800;font-size:11px;align-items:center;justify-content:center;">3</span>
              <div style="font-size:11px; font-weight:600; color:#666; margin-top:3px;">Asignación</div>
            </div>
            <div class="pin" style="top:8px; right:10px;">1</div>
          </div>

          <div class="card" style="padding:14px; display:flex; flex-direction:column; gap:11px; position:relative;">
            <!-- Department -->
            <div style="position:relative;">
              <span class="label-mock" style="color:#222;">Departamento *</span>
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
                <div style="padding:8px; text-align:center; border:2px solid #5E3654; background:#5E3654; color:#fff; font-weight:800; font-size:11px;">TECH</div>
                <div style="padding:8px; text-align:center; border:2px solid #DDDDDD; background:#F8F7F7; color:#222; font-weight:800; font-size:11px;">PROJECT (Montajes y Tareas)</div>
              </div>
              <div class="pin p-navy" style="top:0px; right:0px;">2</div>
            </div>

            <!-- Types -->
            <div style="position:relative;">
              <span class="label-mock" style="color:#222;">Tipo de tarea *</span>
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
                <div style="border:2px solid #DDDDDD; padding:8px; display:flex; gap:8px; align-items:center;">
                  <span style="background:#004876;color:#fff;padding:6px 8px;font-size:12px;">🗓</span>
                  <div><strong style="font-size:11px;">Instalación / Montaje</strong><div style="font-size:9.5px;color:#666;">Con productos, pedido y días</div></div>
                </div>
                <div style="border:2px solid #DDDDDD; padding:8px; display:flex; gap:8px; align-items:center;">
                  <span style="background:#002169;color:#fff;padding:6px 8px;font-size:12px;">🔧</span>
                  <div><strong style="font-size:11px;">Incidencia RMA</strong><div style="font-size:9.5px;color:#666;">Bloqueado 🔒 en Project</div></div>
                </div>
                <div style="border:2px solid #CF095E; background:rgba(0,33,105,0.04); padding:8px; display:flex; gap:8px; align-items:center;">
                  <span style="background:#CF095E;color:#fff;padding:6px 8px;font-size:12px;">🖨</span>
                  <div><strong style="font-size:11px;">Incidencia CXC</strong><div style="font-size:9.5px;color:#666;">S/N o Máquina externa, copias y piezas</div></div>
                </div>
                <div style="border:2px solid #DDDDDD; padding:8px; display:flex; gap:8px; align-items:center;">
                  <span style="background:#5E3654;color:#fff;padding:6px 8px;font-size:12px;">📋</span>
                  <div><strong style="font-size:11px;">Tarea General</strong><div style="font-size:9.5px;color:#666;">Actuación interna o administrativa</div></div>
                </div>
              </div>
              <div class="pin" style="top:0px; right:0px;">3</div>
            </div>

            <!-- Customer -->
            <div style="display:grid; grid-template-columns:1.2fr 0.8fr; gap:10px; align-items:end; position:relative;">
              <div>
                <span class="label-mock" style="color:#222;">Cliente * (elige de la lista o créalo abajo)</span>
                <div class="input-mock" style="background:#fff; border-color:#002169;">Clínica San Lucas S.L. (Huelva) ⌄</div>
              </div>
              <div style="display:flex; justify-content:flex-end;">
                <span class="btn btn-navy">Siguiente →</span>
              </div>
              <div class="pin p-navy" style="top:-6px; left:340px;">4</div>
            </div>
          </div>
        </div>
      </div>
    </div>`
  },
  {
    file: '06_nueva_tarea_cxc_resumen.png',
    html: `
    <div class="canvas">
      <div class="win">
        <div class="win-bar">
          <div class="dots"><span class="dot" style="background:#EA7267"></span><span class="dot" style="background:#F59E0B"></span><span class="dot" style="background:#1A7A4A"></span></div>
          <span>Nueva Tarea — Paso 2 (CXC + Máquina Externa) y Paso 3 (Resumen)</span>
          <span>VistaSatPRO</span>
        </div>
        <div style="padding:14px; display:grid; grid-template-columns:1.08fr 0.92fr; gap:14px;">
          <!-- Step 2 CXC -->
          <div class="card" style="padding:12px 14px; display:flex; flex-direction:column; gap:8px; position:relative;">
            <div style="font-size:11.5px; font-weight:800; color:#002169; border-bottom:1px solid #eee; padding-bottom:5px;">
              Paso 2 · Datos de Incidencia CXC
            </div>
            <div style="background:#E3F0F8; border:1px solid #B6D3E6; padding:7px 9px; font-size:10px; position:relative;">
              <strong>☑ Máquina externa</strong><br/>
              <span style="color:#353740;">Si se marca, no será obligatorio indicar el Nº de Serie ni las copias.</span>
              <div class="pin" style="top:-8px; right:-8px;">1</div>
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:7px;">
              <div><span class="label-mock">Equipo / Modelo</span><div class="input-mock">Ricoh IM C3000</div></div>
              <div><span class="label-mock">Nº de Serie (opcional · externa)</span><div class="input-mock">Opcional (máquina externa)</div></div>
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:7px; position:relative;">
              <div><span class="label-mock">Nº Copias B/N</span><div class="input-mock">45200</div></div>
              <div><span class="label-mock">Nº Copias Color</span><div class="input-mock">18400</div></div>
              <div style="grid-column:1 / -1; font-size:9.5px; color:#666;">ℹ En CXC normal aparece: <em>«Se recomienda añadir el nº de copias (B/N o Color)»</em>.</div>
              <div class="pin p-navy" style="top:12px; right:-6px;">2</div>
            </div>
            <div style="position:relative;">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
                <span class="label-mock" style="margin:0; color:#002169;">Piezas a utilizar (Catálogo)</span>
                <span class="btn btn-navy" style="padding:2px 6px; font-size:9px;">+ Añadir pieza</span>
              </div>
              <div style="display:grid; grid-template-columns:2fr 1fr 0.5fr; gap:5px;">
                <div class="input-mock" style="background:#fff; border-color:#002169;">Fusor Ricoh IM</div>
                <div class="input-mock">D241-40</div>
                <div class="input-mock" style="text-align:center;">1</div>
              </div>
              <div style="background:#fff; border:1px solid #002169; padding:5px 8px; font-size:9.5px; box-shadow:0 4px 10px rgba(0,0,0,0.08);">
                <strong>Fusor Ricoh IM C3000</strong> <span style="float:right; color:#666;">Ref. D241-40</span>
              </div>
              <div class="pin" style="bottom:-10px; right:10px;">3</div>
            </div>
          </div>

          <!-- Step 3 Summary -->
          <div class="card" style="padding:12px 14px; display:flex; flex-direction:column; justify-content:space-between; position:relative;">
            <div>
              <div style="font-size:11.5px; font-weight:800; color:#002169; border-bottom:1px solid #eee; padding-bottom:5px; margin-bottom:8px;">
                Paso 3 · Asignación, Fechas y Resumen
              </div>
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:7px; margin-bottom:8px;">
                <div><span class="label-mock">Asignar a técnico *</span><div class="input-mock">Felipe García</div></div>
                <div><span class="label-mock">Fecha límite / Objetivo</span><div class="input-mock">15/12/2026 (solo fecha)</div></div>
              </div>
              <div style="background:#F8F7F7; border-left:4px solid #002169; padding:9px 11px; font-size:10px;">
                <div style="font-size:9.5px; font-weight:800; color:#002169; text-transform:uppercase; border-bottom:1px solid #ddd; padding-bottom:4px; margin-bottom:6px;">
                  RESUMEN DE LA TAREA
                </div>
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px;">
                  <div><span class="label-mock" style="margin:0;">Departamento</span><strong>Tech</strong></div>
                  <div><span class="label-mock" style="margin:0;">Tipo</span><strong>Incidencia CXC</strong></div>
                  <div><span class="label-mock" style="margin:0;">Cliente</span><strong>Clínica San Lucas</strong></div>
                  <div><span class="label-mock" style="margin:0;">Máquina externa</span><strong>Sí (S/N opcional)</strong></div>
                  <div style="grid-column:1/-1; border-top:1px solid #ddd; padding-top:5px; display:flex; align-items:center; gap:6px;">
                    <span class="avatar" style="background:#5E3654;">FE</span> <strong>Asignado a: Felipe García</strong>
                  </div>
                </div>
              </div>
            </div>
            <div style="display:flex; justify-content:space-between; margin-top:10px;">
              <span class="btn btn-out">← Atrás</span>
              <span class="btn btn-mag">✓ Crear Tarea</span>
            </div>
            <div class="pin p-navy" style="bottom:28px; right:4px;">4</div>
          </div>
        </div>
      </div>
    </div>`
  },
  {
    file: '07_listado_tareas_papelera.png',
    html: `
    <div class="canvas">
      <div class="win">
        <div class="win-bar">
          <div class="dots"><span class="dot" style="background:#EA7267"></span><span class="dot" style="background:#F59E0B"></span><span class="dot" style="background:#1A7A4A"></span></div>
          <span>Todas las Tareas (/tasks) · Filtros, Vistas y Papelera</span>
          <span>VistaSatPRO</span>
        </div>
        <div style="padding:14px; display:flex; flex-direction:column; gap:10px;">
          <!-- Tabs -->
          <div style="display:flex; justify-content:space-between; align-items:center; background:#fff; border:1px solid #ddd; border-radius:8px; padding:7px 10px; position:relative;">
            <div style="display:flex; gap:6px; font-size:10.5px; font-weight:700;">
              <span style="padding:5px 10px; border:1px solid #ddd; background:#F8F7F7;">Abiertas (14)</span>
              <span style="padding:5px 10px; border:1px solid #ddd; background:#F8F7F7;">Cerradas (48)</span>
              <span style="padding:5px 10px; border:1px solid #ddd; background:#F8F7F7;">Canceladas (2)</span>
              <span style="padding:5px 10px; background:#D40000; color:#fff;">🗑 Papelera (2)</span>
            </div>
            <div style="display:flex; gap:6px;">
              <span class="btn btn-ghost" style="padding:5px 9px; font-size:10px;">★ Vistas Guardadas</span>
              <span class="btn btn-mag" style="padding:5px 9px; font-size:10px;">+ Nueva Tarea</span>
            </div>
            <div class="pin" style="top:-8px; left:305px;">1</div>
          </div>

          <div style="display:grid; grid-template-columns:1fr 1fr; gap:12px;">
            <!-- Active card -->
            <div class="card" style="border-left:5px solid #002169; position:relative;">
              <div style="padding:11px 13px;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                  <div><strong style="font-size:11px; color:#002169;">VS-2026-0049</strong> <span class="badge b-petrol">PROJECT</span> <span class="badge b-petrol">• MONTAJE</span></div>
                  <span class="badge b-warn">• MEDIA</span>
                </div>
                <div style="font-size:14px; font-weight:700; margin-top:4px;">Instituto Costa Luz</div>
                <div style="font-size:10.5px; color:#004876; font-weight:600; margin-top:2px;">📅 Acordada: 18/12 · 08:30</div>
                <div style="display:flex; justify-content:space-between; align-items:center; margin-top:8px; padding-top:7px; border-top:1px solid #eee; font-size:10.5px;">
                  <div><span class="badge b-navy">• PENDIENTE</span> <span style="color:#666;">Hoy · 10/12</span></div>
                  <div><span class="avatar" style="background:#004876;">CR</span> Carlos Ruiz ›</div>
                </div>
              </div>
              <div class="pin p-navy" style="top:10px; right:10px;">2</div>
            </div>

            <!-- Unified trash card -->
            <div class="card" style="border-left:5px solid #1A7A4A; position:relative;">
              <div style="padding:11px 13px;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                  <div><strong style="font-size:11px; color:#002169;">VS-2026-0002</strong> <span class="badge b-plum">TECH</span> <span class="badge b-petrol">• INSTALACIÓN</span></div>
                  <span class="badge b-mag">• ALTA</span>
                </div>
                <div style="font-size:14px; font-weight:700; margin-top:4px;">Farmacia central</div>
                <div style="display:flex; justify-content:space-between; align-items:center; margin-top:10px; padding-top:7px; border-top:1px solid #eee; font-size:10.5px;">
                  <div><span class="badge b-ok">• COMPLETADA</span> <span style="color:#666;">Eliminado 3/12</span></div>
                  <div style="color:#666;">👤 Sin asignar ›</div>
                </div>
              </div>
              <div style="background:rgba(212,0,0,0.06); border-top:1px solid rgba(212,0,0,0.22); padding:8px 12px; text-align:center;">
                <div style="font-size:10px; font-weight:700; color:#D40000; margin-bottom:5px;">
                  Eliminado por Administrador VistaSatPRO · 3/12/2026, 7:49:22
                </div>
                <span class="btn" style="background:#fff; color:#002169; border:1px solid rgba(0,33,105,0.35); padding:4px 10px; font-size:10px;">↻ RESTAURAR</span>
              </div>
              <div class="pin" style="bottom:8px; right:14px;">3</div>
            </div>
          </div>
        </div>
      </div>
    </div>`
  },
  {
    file: '08_ficha_parte_cxc_catalogo.png',
    html: `
    <div class="canvas" style="display:grid; grid-template-columns:1fr 258px; gap:14px;">
      <div class="win">
        <div class="win-bar">
          <div class="dots"><span class="dot" style="background:#EA7267"></span><span class="dot" style="background:#F59E0B"></span><span class="dot" style="background:#1A7A4A"></span></div>
          <span>Ficha del Parte (/tasks/[id]) — CXC y Catálogo Automático</span>
          <span>VS-2026-0045</span>
        </div>
        <div style="padding:12px 14px; display:flex; flex-direction:column; gap:10px;">
          <!-- Header actions -->
          <div class="card" style="padding:10px 12px; display:flex; justify-content:space-between; align-items:center; position:relative;">
            <div>
              <span style="font-size:11px; font-weight:800; color:#002169;">VS-2026-0045</span>
              <span class="badge b-plum">TECH</span> <span class="badge b-mag">• CXC</span> <span class="badge b-warn">• EN PROCESO</span>
              <div style="font-size:14px; font-weight:800; margin-top:2px;">Clínica San Lucas S.L.</div>
            </div>
            <div style="display:flex; gap:5px;">
              <span class="btn btn-out" style="padding:4px 8px; font-size:9.5px;">Pendiente</span>
              <span class="btn btn-navy" style="padding:4px 8px; font-size:9.5px;">En Proceso</span>
              <span class="btn btn-out" style="padding:4px 8px; font-size:9.5px;">En Espera</span>
              <span class="btn btn-mag" style="padding:4px 8px; font-size:9.5px;">✓ Cerrar</span>
            </div>
            <div class="pin p-navy" style="top:-6px; right:8px;">1</div>
          </div>

          <!-- CXC Meters -->
          <div class="card" style="padding:10px 12px; position:relative;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
              <strong style="font-size:11px; color:#002169;">⚙ Nº DE SERIE Y LECTURA DE COPIAS (CXC)</strong>
              <span class="badge b-petrol">Máquina externa</span>
            </div>
            <div style="background:#E3F0F8; border:1px solid #B6D3E6; padding:6px 9px; font-size:10px; margin-bottom:7px;">
              <strong>☑ Máquina externa</strong> — No es obligatorio indicar el Nº de Serie ni las copias al cerrar el parte.
            </div>
            <div style="display:grid; grid-template-columns:1.2fr 1fr 1fr 1fr; gap:7px; align-items:end;">
              <div><span class="label-mock">Nº Serie (opc.)</span><div class="input-mock">Opcional</div></div>
              <div><span class="label-mock">Copias B/N</span><div class="input-mock">45200</div></div>
              <div><span class="label-mock">Copias Color</span><div class="input-mock">18400</div></div>
              <span class="btn btn-navy" style="padding:7px; font-size:9.5px;">💾 Guardar CXC</span>
            </div>
            <div class="pin" style="top:8px; left:360px;">2</div>
          </div>

          <!-- Materials + Auto catalog -->
          <div class="card" style="padding:10px 12px; position:relative;">
            <div style="font-size:11px; font-weight:800; color:#002169; margin-bottom:6px;">
              📦 PIEZAS A UTILIZAR / REPUESTOS · AUTO-REGISTRO EN CATÁLOGO
            </div>
            <div style="display:grid; grid-template-columns:2fr 1fr 0.6fr 0.9fr; gap:6px; margin-bottom:6px;">
              <div class="input-mock" style="background:#fff; border-color:#002169;">Kit limpieza láser V2</div>
              <div class="input-mock">KIT-LV2</div>
              <div class="input-mock" style="text-align:center;">1</div>
              <span class="btn btn-mag" style="padding:6px; font-size:9.5px;">+ Añadir</span>
            </div>
            <div style="background:#ECFDF5; border-left:3px solid #1A7A4A; padding:6px 8px; font-size:10px; color:#0F3B24;">
              ✓ Al añadir cualquier producto o pieza manual, <strong>se registra solo en el Catálogo</strong> del departamento para preseleccionarlo la próxima vez.
            </div>
            <div class="pin p-navy" style="top:8px; right:10px;">3</div>
          </div>
        </div>
      </div>

      <!-- Mobile sticky bar -->
      <div class="phone-shell" style="position:relative;">
        <div class="phone-screen" style="justify-content:space-between;">
          <div style="padding:10px;">
            <div style="background:#002169; color:#fff; padding:8px 10px; margin:-10px -10px 8px -10px; font-size:11px; font-weight:700;">← VS-2026-0045 · Móvil</div>
            <div class="card" style="padding:8px; margin-bottom:7px; font-size:10px;">
              <strong style="color:#002169;">Notas Técnicas (editables)</strong>
              <div style="color:#353740; margin-top:3px;">Sustituida unidad de fusión y probado alimentador. <span style="color:#666;">(Editado)</span></div>
            </div>
            <div class="card" style="padding:8px; margin-bottom:7px; font-size:10px;">
              <strong style="color:#002169;">Resolución del Parte *</strong>
              <div class="input-mock" style="margin-top:4px;">Equipo verificado con cliente.</div>
            </div>
            <div class="card" style="padding:8px; font-size:10px;">
              <strong style="color:#002169;">Firma Digital Cliente</strong>
              <div style="height:40px; border:1px dashed #ccc; background:#F8F7F7; display:flex; align-items:center; justify-content:center; color:#002169; font-style:italic; margin-top:4px;">✍ Firmado: Ana Morales</div>
            </div>
          </div>
          <div style="background:#fff; border-top:1px solid #ddd; padding:7px; display:grid; grid-template-columns:1fr 1fr 1fr; gap:4px; text-align:center;">
            <span class="btn btn-out" style="padding:6px 3px; font-size:9px;">✍ Firma</span>
            <span class="btn btn-navy" style="padding:6px 3px; font-size:9px;">⬇ PDF</span>
            <span class="btn btn-mag" style="padding:6px 3px; font-size:9px;">✓ Cerrar</span>
          </div>
        </div>
        <div class="pin" style="bottom:36px; right:-8px;">4</div>
      </div>
    </div>`
  },
  {
    file: '09_calendario_instalaciones.png',
    html: `
    <div class="canvas">
      <div class="win">
        <div class="win-bar">
          <div class="dots"><span class="dot" style="background:#EA7267"></span><span class="dot" style="background:#F59E0B"></span><span class="dot" style="background:#1A7A4A"></span></div>
          <span>Calendario Operativo (/calendar) e Instalaciones / Montajes (/installations)</span>
          <span>Diciembre 2026</span>
        </div>
        <div style="padding:14px; display:grid; grid-template-columns:1.3fr 0.7fr; gap:14px;">
          <!-- Calendar grid with continuous bar + hover popover -->
          <div class="card" style="position:relative;">
            <div style="display:grid; grid-template-columns:repeat(7,1fr); background:#F8F7F7; border-top:3px solid #002169; border-bottom:1px solid #DDDDDD; text-align:center; font-size:9.5px; font-weight:800; color:#002169; padding:6px 0;">
              <div>LUN</div><div>MAR</div><div>MIÉ</div><div>JUE</div><div>VIE</div><div>SÁB</div><div>DOM</div>
            </div>
            <div style="display:grid; grid-template-columns:repeat(7,1fr);">
              <div style="height:78px; border-right:1px solid #eee; border-bottom:1px solid #eee; padding:4px; font-size:10px; font-weight:700;">14</div>
              <div style="height:78px; border-right:1px solid #eee; border-bottom:1px solid #eee; padding:4px; font-size:10px; font-weight:700; position:relative;">
                15
                <div style="background:#004876; color:#fff; font-size:8.5px; font-weight:700; padding:3px 5px; margin-top:5px; margin-right:-5px; border-radius:3px 0 0 3px; white-space:nowrap;">09:00 · VS-2026-0046 [1/3]</div>
              </div>
              <div style="height:78px; border-right:1px solid #eee; border-bottom:1px solid #eee; padding:4px; font-size:10px; font-weight:700; background:rgba(207,9,94,0.04); box-shadow:inset 0 0 0 2px #CF095E; position:relative;">
                16
                <div style="background:#004876; color:#fff; font-size:8.5px; font-weight:700; padding:3px 5px; margin-top:5px; margin-left:-5px; margin-right:-5px; white-space:nowrap;">[2/3] Colegio Miramar</div>
              </div>
              <div style="height:78px; border-right:1px solid #eee; border-bottom:1px solid #eee; padding:4px; font-size:10px; font-weight:700;">
                17
                <div style="background:#004876; color:#fff; font-size:8.5px; font-weight:700; padding:3px 5px; margin-top:5px; margin-left:-5px; border-radius:0 3px 3px 0; white-space:nowrap;">[3/3] Fin montaje</div>
              </div>
              <div style="height:78px; border-right:1px solid #eee; border-bottom:1px solid #eee; padding:4px; font-size:10px; font-weight:700;">
                18
                <div style="border:1px dashed #CF095E; background:#FCE7F1; color:#CF095E; font-size:8.5px; font-weight:700; padding:2px 4px; margin-top:5px;">Objetivo VS-0045</div>
              </div>
              <div style="height:78px; border-right:1px solid #eee; border-bottom:1px solid #eee; padding:4px; font-size:10px; color:#999;">19</div>
              <div style="height:78px; border-bottom:1px solid #eee; padding:4px; font-size:10px; color:#999;">20</div>
            </div>

            <!-- Hover Popover preview -->
            <div style="margin:10px; background:#fff; border:1px solid #002169; border-radius:8px; box-shadow:0 8px 22px rgba(0,0,0,0.18); padding:9px 11px; position:relative;">
              <div style="display:flex; justify-content:space-between; border-bottom:1px solid #eee; padding-bottom:4px; margin-bottom:5px; font-size:10.5px;">
                <strong style="color:#002169;">👁 Vista rápida · Miércoles 16 dic (hover PC / toque móvil)</strong>
                <span class="badge b-petrol">1 evento</span>
              </div>
              <div style="font-size:10px;">
                <strong>VS-2026-0046</strong> · <span class="badge b-petrol">MONTAJE · DÍA 2/3</span> · <strong>Colegio Miramar</strong><br/>
                <span style="color:#666;">Técnico: Carlos Ruiz · 09:00 · 3 días asignados (15–17 dic)</span>
              </div>
              <div class="pin" style="top:-10px; right:8px;">2</div>
            </div>
            <div class="pin p-navy" style="top:86px; left:142px;">1</div>
          </div>

          <!-- Right: Unified installation card + .ics -->
          <div style="display:flex; flex-direction:column; gap:10px;">
            <div class="card" style="border-left:5px solid #002169; position:relative;">
              <div style="padding:10px 12px;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                  <div><strong style="font-size:10.5px; color:#002169;">VS-2026-0029</strong> <span class="badge b-plum">TECH</span></div>
                  <span class="badge b-grey">PENDIENTE</span>
                </div>
                <div style="font-size:13px; font-weight:800; margin-top:3px;">Obispado Provincial</div>
                <div style="font-size:10px; color:#004876; font-weight:600; margin-top:2px;">Panel 75" + Soporte pared</div>
                <div style="font-size:9.5px; color:#666; margin-top:5px;"><span class="avatar" style="background:#5E3654;">FE</span> Felipe García</div>
              </div>
              <div style="background:rgba(207,9,94,0.08); border-top:1px solid rgba(207,9,94,0.22); padding:7px 10px; display:flex; justify-content:space-between; align-items:center;">
                <span style="font-size:9.5px; font-weight:700; color:#CF095E;">Sin fecha acordada</span>
                <span class="btn btn-navy" style="padding:4px 7px; font-size:9.5px;">📅 Asignar fechas</span>
              </div>
              <div class="pin" style="bottom:6px; left:112px;">3</div>
            </div>

            <div class="card" style="padding:10px 12px; position:relative;">
              <strong style="font-size:10.5px; color:#002169;">Planificación Multi-Día y Exportación</strong>
              <div style="font-size:10px; color:#353740; margin-top:4px; line-height:1.45;">
                • <strong>Sin límite de días:</strong> Añade 2, 3, 5 o los días que necesite la obra.<br/>
                • <strong>Hora opcional:</strong> Si la indicas, el calendario detecta solapamientos.<br/>
                • <strong>.ics y PDF Agenda:</strong> Exporta citas a Outlook/Google o imprime la agenda semanal.
              </div>
              <div class="pin p-navy" style="top:8px; right:8px;">4</div>
            </div>
          </div>
        </div>
      </div>
    </div>`
  },
  {
    file: '10_notificaciones_perfil_pwa.png',
    html: `
    <div class="canvas">
      <div class="win">
        <div class="win-bar">
          <div class="dots"><span class="dot" style="background:#EA7267"></span><span class="dot" style="background:#F59E0B"></span><span class="dot" style="background:#1A7A4A"></span></div>
          <span>Notificaciones, Resumen Matutino 08:00 y Mi Perfil (/profile)</span>
          <span>VistaSatPRO</span>
        </div>
        <div style="padding:14px; display:grid; grid-template-columns:1fr 1fr; gap:14px;">
          <!-- Notifications + Morning Digest -->
          <div style="display:flex; flex-direction:column; gap:10px;">
            <div class="card" style="padding:11px 13px; position:relative;">
              <div style="font-size:11.5px; font-weight:800; color:#002169; border-bottom:1px solid #eee; padding-bottom:5px; margin-bottom:7px;">
                🔔 Alertas en Tiempo Real y Preferencias
              </div>
              <div style="display:flex; flex-direction:column; gap:6px; font-size:10px;">
                <div style="background:#FDF2F8; border-left:3px solid #CF095E; padding:6px 8px;">
                  <strong>VS-2026-0045 · Modificado por Admin</strong><br/>
                  <span style="color:#666;">Laura Navarro (Admin) cambió técnico asignado y adjuntó Documento de Interés.</span>
                </div>
                <div style="background:#EFF6FF; border-left:3px solid #004876; padding:6px 8px;">
                  <strong>☀ Resumen Matutino (08:00)</strong><br/>
                  <span style="color:#666;">Hoy en Tech: 3 partes pendientes, 1 CXC vence hoy y 2 instalaciones citadas.</span>
                </div>
              </div>
              <div style="margin-top:8px; font-size:9.5px; color:#353740;">
                ☑ Push en este dispositivo &nbsp; ☑ Alertas de mi departamento &nbsp; ☑ Resumen 08:00
              </div>
              <div class="pin" style="top:8px; right:8px;">1</div>
            </div>
          </div>

          <!-- Profile + Manual PDF + PWA -->
          <div style="display:flex; flex-direction:column; gap:10px;">
            <div class="card" style="padding:11px 13px; position:relative;">
              <div style="font-size:11.5px; font-weight:800; color:#002169; border-bottom:1px solid #eee; padding-bottom:5px; margin-bottom:7px;">
                📖 Manual de Usuario (PDF) — Solo en Mi Perfil
              </div>
              <div style="font-size:10px; color:#353740; margin-bottom:8px;">
                Guía práctica por roles y departamentos: cómo abrir partes, crear clientes, Máquina externa CXC, catálogo y dudas frecuentes.
              </div>
              <div style="display:flex; gap:8px;">
                <span class="btn btn-navy" style="padding:6px 10px; font-size:10px;">↗ Abrir Manual (PDF)</span>
                <span class="btn btn-out" style="padding:6px 10px; font-size:10px;">⬇ Descargar PDF</span>
              </div>
              <div class="pin" style="top:8px; right:8px;">2</div>
            </div>

            <div class="card" style="padding:10px 13px; display:flex; justify-content:space-between; align-items:center; position:relative;">
              <div style="font-size:10px;">
                <strong style="color:#002169;">📱 App Móvil (PWA) y Modo Offline</strong><br/>
                <span style="color:#666;">Instálala en Android/iOS para recibir Push y trabajar sin cobertura.</span>
              </div>
              <span class="btn btn-mag" style="padding:5px 9px; font-size:9.5px;">Instalar App</span>
              <div class="pin p-navy" style="bottom:6px; right:94px;">3</div>
            </div>
          </div>
        </div>
      </div>
    </div>`
  },
];

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({
    viewport: { width: 1080, height: 600 },
    deviceScaleFactor: 1.5,
  });

  const results = [];
  for (const shot of SHOT_DEFS) {
    const fullHtml = `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"/><style>${BASE_CSS}</style></head>
<body>${shot.html}</body>
</html>`;
    await page.setContent(fullHtml, { waitUntil: 'networkidle', timeout: 25000 }).catch(async () => {
      await page.setContent(fullHtml, { waitUntil: 'load' });
    });
    await page.evaluate(() => document.fonts?.ready);
    const el = page.locator('.canvas').first();
    const outPath = path.join(outDir, shot.file);
    await el.screenshot({ path: outPath });
    const stat = fs.statSync(outPath);
    results.push({ file: shot.file, kb: Math.round((stat.size / 1024) * 10) / 10 });
  }
  console.log(JSON.stringify({ ok: true, count: results.length, results }, null, 2));
} finally {
  await browser.close();
}
