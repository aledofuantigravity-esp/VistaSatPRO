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
@import url('https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&display=swap');
:root {
  --navy: #012067;
  --navy-dark: #232F5D;
  --magenta: #D50856;
  --petrol: #004876;
  --plum: #5E3654;
  --burgundy: #9B4956;
  --charcoal: #222222;
  --dark-grey: #353740;
  --mid-grey: #666666;
  --off-white: #F7F7F7;
  --border: #E1E1E1;
  --bg-input: #F7F7F7;
  --success: #1A7A4A;
  --danger: #D40000;
  --warning: #D97706;
}
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: #ECEEF3;
  font-family: 'Poppins', 'Segoe UI', Helvetica, Arial, sans-serif;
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
  background: #232F5D;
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
  font-weight: 600;
  font-size: 11px;
  letter-spacing: 0.02em;
  padding: 6px 12px;
  border-radius: 3px;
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
.b-navy { background: #E6ECF8; color: #012067; border: 1px solid #C2D0EC; }
.b-petrol { background: #E3F0F8; color: #004876; border: 1px solid #B6D3E6; }
.b-plum { background: #F3EBF1; color: #5E3654; border: 1px solid #D7BED0; }
.b-mag { background: #FCE7F1; color: #D50856; border: 1px solid #F3B6D2; }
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
  background: #D50856;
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
.pin.p-navy { background: #012067; }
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
          <div style="width:205px; background:#012067; color:#fff; padding:12px 10px; display:flex; flex-direction:column; justify-content:space-between; position:relative;">
            <div>
              <div style="font-size:15px; font-weight:800; padding-bottom:8px; border-bottom:1px solid rgba(255,255,255,0.12); margin-bottom:8px;">
                Vista<span style="color:#D50856;">Sat</span>PRO
              </div>
              <div style="background:rgba(255,255,255,0.10); border:1px solid rgba(255,255,255,0.16); padding:6px 8px; font-size:10px; display:flex; justify-content:space-between; margin-bottom:10px;">
                <span>🔍 Buscar en todo...</span><span style="background:rgba(0,0,0,0.3); padding:1px 4px; font-size:9px;">Ctrl+K</span>
              </div>
              <div style="font-size:8.5px; font-weight:800; letter-spacing:0.12em; color:rgba(255,255,255,0.5); text-transform:uppercase; padding:4px 6px;">OPERATIVA</div>
              <div style="background:rgba(255,255,255,0.16); border-left:3px solid #D50856; padding:6px 8px; font-size:11px; font-weight:700; margin-bottom:2px;">🏠 Panel General</div>
              <div style="padding:5px 8px; font-size:10.5px; color:rgba(255,255,255,0.82);">📋 Todas las Tareas</div>
              <div style="padding:5px 8px; font-size:10.5px; color:rgba(255,255,255,0.82);">🗓 Instalaciones/Montajes</div>
              <div style="padding:5px 8px; font-size:10.5px; color:rgba(255,255,255,0.82);">📅 Calendario</div>
              <div style="padding:5px 8px; font-size:10.5px; color:rgba(255,255,255,0.82);">➕ Nueva Tarea</div>
              <div style="font-size:8.5px; font-weight:800; letter-spacing:0.12em; color:rgba(255,255,255,0.5); text-transform:uppercase; padding:8px 6px 3px 6px; border-top:1px solid rgba(255,255,255,0.12); margin-top:5px;">GESTIÓN</div>
              <div style="padding:5px 8px; font-size:10.5px; color:rgba(255,255,255,0.82);">🏢 Clientes</div>
              <div style="padding:5px 8px; font-size:10.5px; color:rgba(255,255,255,0.82);">🖨 Parque / Reparaciones</div>
              <div style="padding:5px 8px; font-size:10.5px; color:rgba(255,255,255,0.82);">📦 Productos / Servicios</div>
              <div style="padding:5px 8px; font-size:10.5px; color:rgba(255,255,255,0.82);">👥 Equipo y Roles</div>
              <div style="padding:5px 8px; font-size:10.5px; color:rgba(255,255,255,0.82);">📊 Informes</div>
              <div style="font-size:8.5px; font-weight:800; letter-spacing:0.12em; color:rgba(255,255,255,0.5); text-transform:uppercase; padding:8px 6px 3px 6px; border-top:1px solid rgba(255,255,255,0.12); margin-top:5px;">CUENTA</div>
              <div style="padding:5px 8px; font-size:10.5px; color:#fff; display:flex; justify-content:space-between; align-items:center;">
                <span>🔔 Notificaciones</span><span style="background:#D50856; border-radius:99px; padding:1px 6px; font-size:9px; font-weight:800;">3</span>
              </div>
              <div style="padding:5px 8px; font-size:10.5px; color:rgba(255,255,255,0.82);">🗑 Papelera General</div>
              <div style="padding:5px 8px; font-size:10.5px; color:rgba(255,255,255,0.82);">👤 Mi Perfil (Manual)</div>
            </div>
            <div style="border-top:1px solid rgba(255,255,255,0.12); padding-top:8px; display:flex; align-items:center; gap:7px;">
              <span class="avatar" style="background:#5E3654; border:1px solid rgba(255,255,255,0.35);">AD</span>
              <div style="font-size:10px; line-height:1.25;"><strong>Admin Demo</strong><br/><span style="color:rgba(255,255,255,0.65); font-size:9px;">Administrador</span></div>
            </div>
            <div class="pin" style="top:96px; right:-10px;">1</div>
          </div>
          <!-- Main topbar + body -->
          <div style="flex:1; display:flex; flex-direction:column;">
            <div style="height:48px; background:#fff; border-bottom:1px solid #E1E1E1; padding:0 14px; display:flex; align-items:center; justify-content:space-between; gap:10px; position:relative;">
              <div style="flex:1; background:#F7F7F7; border:1px solid #E1E1E1; border-radius:8px; padding:6px 10px; font-size:10.5px; color:#666; display:flex; justify-content:space-between;">
                <span>🔍 Buscar partes, albarán CRM, S/N, productos o clientes...</span>
                <kbd style="background:#fff; border:1px solid #ccc; padding:0 4px; font-size:9px;">Ctrl+K</kbd>
              </div>
              <div style="display:inline-flex; background:#F7F7F7; border:1px solid #E1E1E1; border-radius:4px; padding:2px; gap:2px; position:relative;">
                <span style="background:#012067; color:#fff; padding:4px 8px; font-size:10px; font-weight:700;">Global</span>
                <span style="background:#5E3654; color:#fff; padding:4px 8px; font-size:10px; font-weight:700; opacity:0.85;">Tech</span>
                <span style="background:#004876; color:#fff; padding:4px 8px; font-size:10px; font-weight:700; opacity:0.85;">Project</span>
              </div>
              <div style="display:flex; align-items:center; gap:6px; font-size:10.5px; font-weight:600; color:#666;">
                <span class="avatar" style="background:#5E3654;">AD</span> Admin Demo
              </div>
              <div class="pin" style="top:34px; left:240px;">2</div>
              <div class="pin p-navy" style="top:34px; right:148px;">3</div>
            </div>
            <div style="padding:14px; flex:1; display:flex; flex-direction:column; gap:10px;">
              <div style="background:linear-gradient(90deg,#012067,#004876); color:#fff; border-radius:10px; padding:14px 16px;">
                <span class="badge" style="background:#D50856; color:#fff;">CENTRO DE CONTROL SAT · GLOBAL (TECH + PROJECT)</span>
                <div style="font-size:17px; font-weight:800; margin-top:5px;">Hola, Admin Demo</div>
                <div style="font-size:11px; color:rgba(255,255,255,0.82); margin-top:2px;">14 partes activos · 5 instalaciones/montajes programados · SLA al día</div>
              </div>
              <div class="card" style="padding:12px; display:grid; grid-template-columns:1fr 1fr; gap:10px;">
                <div style="background:#F5EFF4; border-left:4px solid #5E3654; padding:8px 10px;">
                  <strong style="color:#5E3654; font-size:11px;">División Tech (#5E3654)</strong>
                  <div style="font-size:10px; color:#353740; margin-top:2px;">Instalaciones · Incidencias RMA · Incidencias CXC · Tareas</div>
                </div>
                <div style="background:#E3F0F8; border-left:4px solid #004876; padding:8px 10px;">
                  <strong style="color:#004876; font-size:11px;">División Project (#004876)</strong>
                  <div style="font-size:10px; color:#353740; margin-top:2px;">Montajes, Incidencias de Mobiliario y Tareas generales (sin RMA/CXC)</div>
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
            <div style="background:#012067; color:#fff; padding:10px 11px; display:flex; justify-content:space-between; align-items:center;">
              <strong style="font-size:13px;">Vista<span style="color:#D50856;">Sat</span>PRO</strong>
              <div style="display:flex; gap:6px; align-items:center; font-size:10px;">
                <span style="background:rgba(255,255,255,0.16); padding:3px 7px; border-radius:99px;">🔍 Buscar</span>
                <span>🔔<sup style="background:#D50856; padding:0 4px; border-radius:99px; font-size:8px;">3</sup></span>
              </div>
            </div>
            <div style="background:#fff; border-bottom:1px solid #ddd; padding:5px 8px; display:flex; justify-content:space-between; align-items:center; font-size:9px;">
              <strong style="color:#666;">ÁMBITO</strong>
              <span><strong style="background:#012067;color:#fff;padding:2px 5px;">Global</strong> <span style="padding:2px 4px;color:#5E3654;font-weight:700;">Tech</span> <span style="padding:2px 4px;color:#004876;font-weight:700;">Project</span></span>
            </div>
            <div style="padding:9px; display:flex; flex-direction:column; gap:7px;">
              <div class="card" style="padding:8px; border-left:4px solid #012067;">
                <div style="font-size:9px; font-weight:800; color:#012067;">VS-2026-0041 · <span style="color:#5E3654;">TECH</span></div>
                <div style="font-size:11px; font-weight:800;">Clínica Modelo Demo</div>
                <div style="font-size:9.5px; color:#666;">Revisión impresora planta 2</div>
              </div>
              <div style="background:#fff; border:1px solid #ddd; border-radius:10px; padding:8px; font-size:9.5px;">
                <strong style="color:#012067;">Menú «Más» en móvil:</strong>
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:4px; margin-top:5px;">
                  <div style="background:#F7F7F7; border:1px solid #ddd; padding:4px; font-weight:700;">🖨 Parque</div>
                  <div style="background:#F7F7F7; border:1px solid #ddd; padding:4px; font-weight:700;">🏢 Clientes</div>
                  <div style="background:#F7F7F7; border:1px solid #ddd; padding:4px; font-weight:700;">🗑 Papelera</div>
                  <div style="background:#F7F7F7; border:1px solid #ddd; padding:4px; font-weight:700;">👤 Mi Perfil</div>
                </div>
              </div>
            </div>
          </div>
          <div style="background:#fff; border-top:1px solid #ddd; padding:6px 4px; display:grid; grid-template-columns:repeat(5,1fr); text-align:center; font-size:9px; font-weight:700; position:relative;">
            <div style="color:#012067; border-top:2px solid #D50856; padding-top:2px;">🏠<br/>Inicio</div>
            <div style="color:#666; padding-top:2px;">📋<br/>Tareas</div>
            <div style="color:#666; padding-top:2px;">➕<br/>Nueva</div>
            <div style="color:#666; padding-top:2px;">🗓<br/>Inst.</div>
            <div style="color:#D50856; padding-top:2px;">☰<br/>Más</div>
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
          <div style="background:linear-gradient(90deg,#012067,#004876); color:#fff; border-radius:10px; padding:13px 16px; display:flex; justify-content:space-between; align-items:center; position:relative;">
            <div>
              <span class="badge" style="background:#D50856; color:#fff;">CENTRO DE CONTROL SAT · TECH</span>
              <div style="font-size:18px; font-weight:800; margin-top:4px;">Hola, Admin Demo</div>
              <div style="font-size:11px; color:rgba(255,255,255,0.85);">12 partes activos · 4 inst. programadas · SLA al día</div>
            </div>
            <div style="display:flex; gap:7px;">
              <span class="btn" style="background:rgba(207,9,94,0.3); border:1px solid #D50856; color:#fff;">🔔 Notificaciones (2)</span>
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
            <div class="card" style="padding:10px; border:2px solid #012067;">
              <div style="display:flex; justify-content:space-between;"><span style="background:#012067;color:#fff;padding:4px 6px;border-radius:4px;font-size:11px;">🔧</span><span class="badge" style="background:#012067;color:#fff;">Activo ⌃</span></div>
              <div style="font-size:21px; font-weight:800; margin-top:8px;">7</div>
              <div style="font-size:11px; font-weight:700;">En Proceso</div>
              <div style="font-size:9.5px; color:#666;">Actualmente en curso</div>
            </div>
            <div class="card" style="padding:10px;">
              <div style="display:flex; justify-content:space-between;"><span style="background:#D50856;color:#fff;padding:4px 6px;border-radius:4px;font-size:11px;">⚠</span><span class="badge b-grey">Ver ⌄</span></div>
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
                    <strong style="font-size:11px; color:#012067;">VS-2026-0045</strong>
                    <span class="badge b-plum">TECH</span>
                    <span class="badge b-mag">• CXC</span>
                  </div>
                  <span class="badge b-danger">• URGENTE</span>
                </div>
                <div style="font-size:14px; font-weight:700; margin-top:4px;">Clínica Modelo Demo</div>
                <div style="font-size:10.5px; color:#004876; font-weight:600; margin-top:2px;">🔧 Ricoh IM C3500 · S/N 3049-AB</div>
                <div style="display:flex; justify-content:space-between; align-items:center; margin-top:8px; padding-top:7px; border-top:1px solid #eee; font-size:10.5px;">
                  <div><span class="badge b-warn">• EN PROCESO</span> <span style="color:#666;">Hoy · 10/12</span></div>
                  <div style="display:flex; align-items:center; gap:5px; color:#666;"><span class="avatar" style="background:#5E3654;">T1</span> Técnico Demo 1 ›</div>
                </div>
              </div>
              <div style="display:grid; grid-template-columns:1fr 1fr; background:#F7F7F7; border-top:1px solid #eee; font-size:10.5px; font-weight:700; color:#012067; text-align:center;">
                <div style="padding:7px; border-right:1px solid #eee;">📍 Abrir Maps</div>
                <div style="padding:7px;">📞 Llamar</div>
              </div>
            </div>

            <div class="card" style="border-left:5px solid #012067;">
              <div style="padding:11px 13px;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                  <div style="display:flex; gap:5px; align-items:center;">
                    <strong style="font-size:11px; color:#012067;">VS-2026-0046</strong>
                    <span class="badge b-petrol">PROJECT</span>
                    <span class="badge b-petrol">• MONTAJE</span>
                  </div>
                  <span class="badge b-mag">• ALTA</span>
                </div>
                <div style="font-size:14px; font-weight:700; margin-top:4px;">Centro Formativo Ejemplo</div>
                <div style="font-size:10.5px; color:#004876; font-weight:600; margin-top:2px;">📅 Acordada: 14–16 dic · 09:00</div>
                <div style="display:flex; justify-content:space-between; align-items:center; margin-top:8px; padding-top:7px; border-top:1px solid #eee; font-size:10.5px;">
                  <div><span class="badge b-navy">• PENDIENTE</span> <span style="color:#666;">Hace 2 días</span></div>
                  <div style="display:flex; align-items:center; gap:5px; color:#666;"><span class="avatar" style="background:#004876;">T2</span> Técnico Demo 2 ›</div>
                </div>
              </div>
              <div style="display:grid; grid-template-columns:1fr 1fr; background:#F7F7F7; border-top:1px solid #eee; font-size:10.5px; font-weight:700; color:#012067; text-align:center;">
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
          <div style="padding:12px 15px; border-bottom:1px solid #E1E1E1; display:flex; align-items:center; gap:10px; background:#fff;">
            <span style="color:#D50856; font-size:15px;">🔍</span>
            <span style="font-size:13px; font-weight:600; color:#222; flex:1;">ALB-2026-04</span>
            <span class="badge b-grey">ESC PARA CERRAR</span>
          </div>
          <div style="background:#F7F7F7; padding:7px 14px; border-bottom:1px solid #E1E1E1; display:flex; gap:6px; flex-wrap:wrap;">
            <span class="badge" style="background:#012067;color:#fff;">Todo (6)</span>
            <span class="badge b-grey">Partes (2)</span>
            <span class="badge b-grey">Albaranes / Notas (2)</span>
            <span class="badge b-grey">Productos (1)</span>
            <span class="badge b-grey">Clientes (1)</span>
            <span class="badge b-danger">Papelera (0)</span>
          </div>
          <div style="padding:12px 14px; display:flex; flex-direction:column; gap:8px; background:#fff;">
            <div style="border:1px solid #E5E7EB; border-left:4px solid #004876; padding:9px 11px; display:flex; justify-content:space-between; align-items:center;">
              <div>
                <div style="font-size:11px; font-weight:800; color:#012067;">VS-2026-0041 · Centro Formativo Ejemplo <span class="badge b-petrol">PROJECT · MONTAJE</span></div>
                <div style="font-size:10.5px; color:#353740; margin-top:2px;">Albarán cotejado: <mark style="background:#FCE7F1; color:#D50856; font-weight:700; padding:0 3px;">ALB-2026-0412</mark> · Panel interactivo 75"</div>
              </div>
              <span class="btn btn-navy" style="padding:4px 9px; font-size:10px;">Abrir ›</span>
            </div>
            <div style="border:1px solid #E5E7EB; border-left:4px solid #D50856; padding:9px 11px; display:flex; justify-content:space-between; align-items:center;">
              <div>
                <div style="font-size:11px; font-weight:800; color:#012067;">VS-2026-0038 · Clínica Modelo Demo <span class="badge b-mag">CXC</span></div>
                <div style="font-size:10.5px; color:#353740; margin-top:2px;">Albarán CRM: <mark style="background:#FCE7F1; color:#D50856; font-weight:700; padding:0 3px;">ALB-2026-0409</mark> · Fusor unidad imagen</div>
              </div>
              <span class="btn btn-navy" style="padding:4px 9px; font-size:10px;">Abrir ›</span>
            </div>
            <div style="border:1px solid #E5E7EB; padding:8px 11px; background:#F7F7F7; font-size:10.5px; color:#666;">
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
          <span>Directorio Ágil de Clientes (/customers) y Aviso de Duplicados</span>
          <span>VistaSatPRO</span>
        </div>
        <div style="padding:13px; display:grid; grid-template-columns:1.1fr 0.9fr; gap:13px;">
          <!-- Left: Directorio Agil + Tarjeta con WhatsApp -->
          <div style="display:flex; flex-direction:column; gap:9px;">
            <div class="card" style="padding:9px 11px; position:relative;">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:7px;">
                <strong style="font-size:11.5px; color:#012067;">Directorio Ágil (/customers)</strong>
                <div style="display:flex; gap:5px;">
                  <span class="btn btn-out" style="padding:4px 7px; font-size:9px;">⬇ Exportar CSV</span>
                  <span class="btn btn-mag" style="padding:4px 7px; font-size:9px;">+ Nuevo Cliente</span>
                </div>
              </div>
              <div style="display:flex; flex-wrap:wrap; gap:5px; align-items:center; font-size:9.5px;">
                <span class="badge b-mag" style="padding:3px 8px;">Solo con partes activos (12)</span>
                <span style="background:#F7F7F7; border:1px solid #DDD; padding:3px 7px; font-weight:700;">Orden: Más partes activos ⌄</span>
                <span style="border:1px solid #012067; display:inline-flex; overflow:hidden; font-weight:800; font-size:9px;">
                  <span style="background:#012067; color:#fff; padding:3px 7px;">Tarjetas</span>
                  <span style="background:#fff; color:#012067; padding:3px 7px;">Tabla</span>
                </span>
              </div>
              <div class="pin" style="bottom:6px; right:8px;">1</div>
              <div class="pin p-navy" style="top:-8px; right:188px;">2</div>
            </div>

            <div class="card" style="border-left:5px solid #012067; position:relative;">
              <div style="padding:10px 12px;">
                <div style="display:flex; justify-content:space-between; align-items:flex-start;">
                  <div style="display:flex; align-items:center; gap:8px;">
                    <span class="avatar" style="background:#D50856; width:26px; height:26px; font-size:10px;">EN</span>
                    <div>
                      <div style="font-size:13px; font-weight:800; color:#222;">Empresa Ejemplo Norte</div>
                      <div style="font-size:9.5px; color:#666;">📍 Calle Ejemplo, 10, Ciudad Demo</div>
                    </div>
                  </div>
                  <span class="badge b-grey">B-00000001</span>
                </div>
                <div style="font-size:10px; color:#353740; margin-top:6px;">
                  📞 Contacto Ejemplo · <strong style="color:#012067;">600 000 101</strong>
                </div>
                <div style="display:flex; justify-content:space-between; align-items:center; border-top:1px solid #eee; margin-top:7px; padding-top:6px; font-size:9.5px;">
                  <span><strong style="color:#012067;">3 partes</strong> · <strong style="color:#D50856;">1 activo</strong></span>
                  <span style="color:#D50856; font-weight:800;">Ver ficha 360° →</span>
                </div>
              </div>
              <div style="display:grid; grid-template-columns:1fr 1fr 1fr; border-top:1px solid #E5E7EB; background:#FAFAFC; font-size:9.5px; font-weight:800; text-align:center;">
                <div style="padding:6px; color:#D50856; border-right:1px solid #E5E7EB;">📍 Maps</div>
                <div style="padding:6px; color:#012067; border-right:1px solid #E5E7EB;">📞 Llamar</div>
                <div style="padding:6px; color:#1A7A4A;">💬 WhatsApp</div>
              </div>
              <div class="pin" style="bottom:4px; right:8px;">3</div>
            </div>
          </div>

          <!-- Right: Alta + Aviso no bloqueante de posible duplicado -->
          <div style="display:flex; flex-direction:column; gap:9px;">
            <div class="card" style="padding:11px 13px; border-left:4px solid #D50856; position:relative;">
              <div style="font-size:11.5px; font-weight:800; color:#012067; margin-bottom:6px;">
                Alta Manual o en Paso 1 + Detector de Duplicados
              </div>
              <div style="display:grid; grid-template-columns:1.35fr 0.65fr; gap:7px; margin-bottom:8px;">
                <div><span class="label-mock">Nombre / Razón social *</span><div class="input-mock" style="background:#fff; border-color:#012067;">Empresa Ejemplo Norte S.L.</div></div>
                <div><span class="label-mock">CIF / NIF</span><div class="input-mock">B00000001</div></div>
              </div>

              <div style="background:#FFFBEB; border:1px solid #FCD34D; padding:8px 9px; font-size:9.5px; color:#78350F; margin-bottom:8px; position:relative;">
                <div style="font-weight:800; margin-bottom:4px;">⚠ Posible cliente duplicado detectado (1)</div>
                <div style="background:rgba(255,255,255,0.85); border:1px solid #FDE68A; padding:5px 7px; display:flex; justify-content:space-between; align-items:center; gap:6px;">
                  <div>
                    <strong style="color:#222;">Empresa Ejemplo Norte</strong> · B-00000001<br/>
                    <span style="font-size:8.5px; color:#92400E;">Mismo CIF / NIF (no bloquea si es sede distinta)</span>
                  </div>
                  <span class="btn btn-navy" style="padding:4px 7px; font-size:8.5px;">Usar este</span>
                </div>
                <div class="pin p-navy" style="top:-8px; right:-6px;">4</div>
              </div>

              <div style="background:#ECFDF5; border-left:3px solid #1A7A4A; padding:6px 8px; font-size:9.5px; color:#0F3B24;">
                <strong>✓ Alta desde Nueva Tarea:</strong> Si continúas sin elegirlo, el cliente se guarda solo en el directorio para futuros partes.
              </div>
            </div>

            <div class="card" style="padding:9px 12px; font-size:9.5px; color:#353740; line-height:1.45;">
              <strong style="color:#012067;">Permisos rápidos:</strong> Todos crean clientes nuevos y exportan CSV/PDF. Los técnicos pueden editar sus propias altas; Coordinadores y Admin editan cualquiera y activan/desactivan fichas.
            </div>
          </div>
        </div>
      </div>
    </div>`
  },
  {
    file: '04b_cliente_ficha_360.png',
    html: `
    <div class="canvas">
      <div class="win" style="position:relative;">
        <div class="win-bar">
          <div class="dots"><span class="dot" style="background:#EA7267"></span><span class="dot" style="background:#F59E0B"></span><span class="dot" style="background:#1A7A4A"></span></div>
          <span>Ficha 360° de Cliente (/customers?selected=...)</span>
          <span>VistaSatPRO</span>
        </div>
        <div style="padding:12px 14px; background:#fff;">
          <!-- Modal Header -->
          <div style="background:#012067; color:#fff; padding:11px 14px; border-radius:8px 8px 0 0; display:flex; justify-content:space-between; align-items:center; position:relative;">
            <div style="display:flex; align-items:center; gap:10px;">
              <span class="avatar" style="background:#D50856; width:30px; height:30px; font-size:11px;">EN</span>
              <div>
                <div style="font-size:14px; font-weight:800;">Empresa Ejemplo Norte</div>
                <div style="font-size:10px; opacity:0.9;">CIF: B-00000001 &nbsp;<span style="background:rgba(255,255,255,0.18); padding:1px 6px; border-radius:3px;">📋 Copiar CIF</span></div>
              </div>
            </div>
            <span style="font-size:16px; opacity:0.8;">✕</span>
          </div>

          <div style="border:1px solid #E2E4EA; border-top:none; border-radius:0 0 8px 8px; padding:12px 14px; display:flex; flex-direction:column; gap:10px;">
            <!-- 4 Mini KPIs -->
            <div style="display:grid; grid-template-columns:repeat(4, 1fr); gap:8px; position:relative;">
              <div style="background:#F7F7F7; border:1px solid #DDD; border-radius:5px; padding:7px 9px;">
                <div style="font-size:8.5px; font-weight:800; color:#666;">TOTAL PARTES</div>
                <div style="font-size:16px; font-weight:800; color:#012067;">4</div>
              </div>
              <div style="background:#FDF2F8; border:1px solid #F9A8D4; border-radius:5px; padding:7px 9px;">
                <div style="font-size:8.5px; font-weight:800; color:#D50856;">ABIERTOS AHORA</div>
                <div style="font-size:16px; font-weight:800; color:#D50856;">1</div>
              </div>
              <div style="background:#ECFDF5; border:1px solid #A7F3D0; border-radius:5px; padding:7px 9px;">
                <div style="font-size:8.5px; font-weight:800; color:#1A7A4A;">COMPLETADOS</div>
                <div style="font-size:16px; font-weight:800; color:#1A7A4A;">3</div>
              </div>
              <div style="background:#EFF6FF; border:1px solid #BFDBFE; border-radius:5px; padding:7px 9px;">
                <div style="font-size:8.5px; font-weight:800; color:#004876;">ÚLTIMA VISITA</div>
                <div style="font-size:14px; font-weight:800; color:#222;">10/12/2026</div>
              </div>
              <div class="pin" style="top:-8px; right:8px;">1</div>
            </div>

            <!-- Address + 1-tap Contact -->
            <div style="background:#F7F7F7; border:1px solid #DDD; border-radius:6px; padding:9px 11px; display:grid; grid-template-columns:1fr 1fr; gap:10px; font-size:10px; position:relative;">
              <div>
                <div style="font-size:8.5px; font-weight:800; color:#666; text-transform:uppercase;">Dirección</div>
                <div style="font-weight:700; color:#222; margin:2px 0;">Calle Ejemplo, 10, 00001, Ciudad Demo</div>
                <div style="display:flex; gap:10px; font-weight:700;">
                  <span style="color:#D50856;">Abrir en Google Maps ↗</span>
                  <span style="color:#012067;">📋 Copiar dirección</span>
                </div>
              </div>
              <div>
                <div style="font-size:8.5px; font-weight:800; color:#666; text-transform:uppercase;">Contacto Principal</div>
                <div style="font-weight:700; color:#222; margin:2px 0;">Contacto Ejemplo</div>
                <div style="display:flex; gap:10px; font-weight:700;">
                  <span style="color:#012067;">📞 600000101</span>
                  <span style="color:#1A7A4A;">💬 WhatsApp</span>
                  <span style="color:#004876;">✉ Email</span>
                </div>
              </div>
              <div class="pin p-navy" style="top:6px; right:8px;">2</div>
            </div>

            <!-- Compact 4-in-1 Action Row -->
            <div style="display:grid; grid-template-columns:repeat(4, 1fr); gap:8px; position:relative;">
              <span class="btn btn-mag" style="padding:7px 8px; font-size:10px;">+ NUEVA TAREA</span>
              <span class="btn btn-navy" style="padding:7px 8px; font-size:10px;">⬇ HISTORIAL PDF</span>
              <span class="btn btn-out" style="padding:7px 8px; font-size:10px;">✏ EDITAR FICHA</span>
              <span class="btn" style="background:#D40000; color:#fff; padding:7px 8px; font-size:10px;">⏻ DESACTIVAR</span>
              <div class="pin" style="top:-10px; left:49%;">3</div>
            </div>

            <!-- Filterable Task History -->
            <div style="border-top:1px solid #E5E7EB; padding-top:9px; position:relative;">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:7px;">
                <strong style="font-size:10.5px; color:#012067;">HISTORIAL DE PARTES (4)</strong>
                <div style="display:flex; gap:6px; align-items:center;">
                  <div class="input-mock" style="background:#fff; padding:4px 8px; width:215px; font-size:9.5px; color:#777;">🔍 Código, equipo, S/N o técnico...</div>
                  <div style="display:inline-flex; border:1px solid #DDD; font-size:9.5px; font-weight:800;">
                    <span style="background:#012067; color:#fff; padding:4px 8px;">Todos</span>
                    <span style="background:#fff; color:#353740; padding:4px 8px;">Abiertos</span>
                    <span style="background:#fff; color:#353740; padding:4px 8px;">Cerrados</span>
                  </div>
                </div>
              </div>
              <div class="card" style="padding:8px 10px; border-left:4px solid #012067; display:flex; justify-content:space-between; align-items:center;">
                <div style="font-size:10px;">
                  <strong style="color:#012067;">VS-2026-0101</strong>
                  <span class="badge b-plum">TECH</span>
                  <span class="badge b-petrol">• INSTALACIÓN</span>
                  <span class="badge b-grey">• PENDIENTE</span>
                  <div style="color:#353740; margin-top:3px;">Instalación de 2 pantallas interactivas de demostración en sala de formación.</div>
                </div>
                <span style="color:#012067; font-weight:800;">›</span>
              </div>
              <div class="pin p-navy" style="bottom:6px; right:26px;">4</div>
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
              <span style="display:inline-flex;width:24px;height:24px;border-radius:50%;background:#D50856;color:#fff;font-weight:800;font-size:11px;align-items:center;justify-content:center;">1</span>
              <div style="font-size:11px; font-weight:800; color:#012067; margin-top:3px;">Tipo y Cliente</div>
            </div>
            <div>
              <span style="display:inline-flex;width:24px;height:24px;border-radius:50%;background:#F7F7F7;border:1px solid #ddd;color:#666;font-weight:800;font-size:11px;align-items:center;justify-content:center;">2</span>
              <div style="font-size:11px; font-weight:600; color:#666; margin-top:3px;">Datos del Parte</div>
            </div>
            <div>
              <span style="display:inline-flex;width:24px;height:24px;border-radius:50%;background:#F7F7F7;border:1px solid #ddd;color:#666;font-weight:800;font-size:11px;align-items:center;justify-content:center;">3</span>
              <div style="font-size:11px; font-weight:600; color:#666; margin-top:3px;">Asignación</div>
            </div>
            <div class="pin" style="top:8px; right:10px;">1</div>
          </div>

          <div class="card" style="padding:14px; display:flex; flex-direction:column; gap:11px; position:relative;">
            <!-- Department -->
            <div style="position:relative;">
              <span class="label-mock" style="color:#222;">Departamento *</span>
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
                <div style="padding:8px; text-align:center; border:2px solid #5E3654; background:#5E3654; color:#fff; font-weight:800; font-size:11px;">TECH (4 tipos visibles)</div>
                <div style="padding:8px; text-align:center; border:2px solid #004876; background:#E3F0F8; color:#004876; font-weight:800; font-size:11px;">PROJECT (3 tipos visibles)</div>
              </div>
              <div class="pin p-navy" style="top:0px; right:0px;">2</div>
            </div>

            <!-- Types filtered cleanly by department -->
            <div style="display:grid; grid-template-columns:1.15fr 0.85fr; gap:12px; position:relative;">
              <div>
                <span class="label-mock" style="color:#5E3654;">Tarjetas mostradas en TECH</span>
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:7px;">
                  <div style="border:2px solid #E1E1E1; padding:7px; display:flex; gap:7px; align-items:center;">
                    <span style="background:#004876;color:#fff;padding:5px 7px;font-size:11px;">🗓</span>
                    <div><strong style="font-size:10.5px;">Instalación</strong><div style="font-size:9px;color:#666;">Pedido, productos y días</div></div>
                  </div>
                  <div style="border:2px solid #E1E1E1; padding:7px; display:flex; gap:7px; align-items:center;">
                    <span style="background:#012067;color:#fff;padding:5px 7px;font-size:11px;">🔧</span>
                    <div><strong style="font-size:10.5px;">Incidencia RMA</strong><div style="font-size:9px;color:#666;">Reparación y S/N</div></div>
                  </div>
                  <div style="border:2px solid #D50856; background:rgba(213,8,86,0.04); padding:7px; display:flex; gap:7px; align-items:center;">
                    <span style="background:#D50856;color:#fff;padding:5px 7px;font-size:11px;">🖨</span>
                    <div><strong style="font-size:10.5px;">Incidencia CXC</strong><div style="font-size:9px;color:#666;">S/N, copias y piezas</div></div>
                  </div>
                  <div style="border:2px solid #E1E1E1; padding:7px; display:flex; gap:7px; align-items:center;">
                    <span style="background:#5E3654;color:#fff;padding:5px 7px;font-size:11px;">📋</span>
                    <div><strong style="font-size:10.5px;">Tarea General</strong><div style="font-size:9px;color:#666;">Gestión interna</div></div>
                  </div>
                </div>
              </div>
              <div style="background:#F0F6FA; border:1px solid #B6D3E6; border-radius:6px; padding:8px;">
                <span class="label-mock" style="color:#004876;">Tarjetas mostradas en PROJECT</span>
                <div style="display:flex; flex-direction:column; gap:5px;">
                  <div style="background:#fff; border:1.5px solid #B6D3E6; padding:5px 8px; display:flex; gap:7px; align-items:center;">
                    <span style="background:#004876;color:#fff;padding:3px 6px;font-size:10px;">🗓</span>
                    <div><strong style="font-size:10px;">Montaje</strong> <span style="font-size:8.5px;color:#666;">· Productos y días</span></div>
                  </div>
                  <div style="background:#FFFBEB; border:1.5px solid #D97706; padding:5px 8px; display:flex; gap:7px; align-items:center;">
                    <span style="background:#D97706;color:#fff;padding:3px 6px;font-size:10px;">🪑</span>
                    <div><strong style="font-size:10px; color:#92400E;">Incidencia Mobiliario</strong> <span style="font-size:8.5px;color:#92400E;">· Nuevo (sin S/N)</span></div>
                  </div>
                  <div style="background:#fff; border:1.5px solid #D7BED0; padding:5px 8px; display:flex; gap:7px; align-items:center;">
                    <span style="background:#5E3654;color:#fff;padding:3px 6px;font-size:10px;">📋</span>
                    <div><strong style="font-size:10px;">Tarea General</strong> <span style="font-size:8.5px;color:#666;">· Seguimiento</span></div>
                  </div>
                </div>
              </div>
              <div class="pin" style="top:-6px; right:-6px;">3</div>
            </div>

            <!-- Customer -->
            <div style="display:grid; grid-template-columns:1.35fr 0.65fr; gap:10px; align-items:end; position:relative;">
              <div>
                <span class="label-mock" style="color:#222;">Cliente * (Buscador inteligente por nombre, CIF, ciudad o teléfono)</span>
                <div class="input-mock" style="background:#fff; border-color:#012067;">🔍 Clínica Modelo Demo S.L. · B12345678 · Córdoba ⌄</div>
              </div>
              <div style="display:flex; justify-content:flex-end;">
                <span class="btn btn-navy">Siguiente →</span>
              </div>
              <div class="pin p-navy" style="top:-6px; left:400px;">4</div>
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
            <div style="font-size:11.5px; font-weight:800; color:#012067; border-bottom:1px solid #eee; padding-bottom:5px;">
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
              <span class="label-mock" style="color:#012067;">Descripción de la incidencia CXC *</span>
              <div class="input-mock" style="background:#fff; border-color:#012067; min-height:54px; font-weight:500;">
                Atasco repetido en bandeja bypass y líneas verticales en impresión a color. Revisar fusor y rodillos al llegar a cliente.
              </div>
              <div class="pin" style="bottom:-8px; right:8px;">3</div>
            </div>
          </div>

          <!-- Step 3 Summary -->
          <div class="card" style="padding:12px 14px; display:flex; flex-direction:column; justify-content:space-between; position:relative;">
            <div>
              <div style="font-size:11.5px; font-weight:800; color:#012067; border-bottom:1px solid #eee; padding-bottom:5px; margin-bottom:8px;">
                Paso 3 · Asignación, Fechas y Resumen
              </div>
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:7px; margin-bottom:8px;">
                <div><span class="label-mock">Asignar a técnico *</span><div class="input-mock">Técnico Demo 1</div></div>
                <div><span class="label-mock">Fecha límite / Objetivo</span><div class="input-mock">15/12/2026 (solo fecha)</div></div>
              </div>
              <div style="background:#F7F7F7; border-left:4px solid #012067; padding:9px 11px; font-size:10px;">
                <div style="font-size:9.5px; font-weight:800; color:#012067; text-transform:uppercase; border-bottom:1px solid #ddd; padding-bottom:4px; margin-bottom:6px;">
                  RESUMEN DE LA TAREA
                </div>
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px;">
                  <div><span class="label-mock" style="margin:0;">Departamento</span><strong>Tech</strong></div>
                  <div><span class="label-mock" style="margin:0;">Tipo</span><strong>Incidencia CXC</strong></div>
                  <div><span class="label-mock" style="margin:0;">Cliente</span><strong>Clínica Modelo Demo</strong></div>
                  <div><span class="label-mock" style="margin:0;">Máquina externa</span><strong>Sí (S/N opcional)</strong></div>
                  <div style="grid-column:1/-1; border-top:1px solid #ddd; padding-top:5px; display:flex; align-items:center; gap:6px;">
                    <span class="avatar" style="background:#5E3654;">T1</span> <strong>Asignado a: Técnico Demo 1</strong>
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
          <span>Papelera General Unificada (/trash) · Retención automática 30 días naturales</span>
          <span>Menú Cuenta</span>
        </div>
        <div style="padding:14px; display:flex; flex-direction:column; gap:10px;">
          <!-- Scope Banner -->
          <div style="background:#E6ECF8; border-left:4px solid #012067; padding:7px 11px; display:flex; justify-content:space-between; align-items:center; font-size:10px;">
            <span><strong>Alcance por rol:</strong> Administrador ve todo · Coordinador su dpto. (sin usuarios) · Técnico solo sus propios borrados.</span>
            <span class="badge b-danger">Autopurga &gt; 30 días</span>
          </div>

          <!-- 8 Category Filter Chips -->
          <div style="display:flex; gap:5px; flex-wrap:wrap; background:#fff; border:1px solid #ddd; border-radius:8px; padding:7px 10px; position:relative;">
            <span style="padding:4px 9px; background:#012067; color:#fff; font-size:9.5px; font-weight:700; border-radius:4px;">Todos (6)</span>
            <span style="padding:4px 8px; background:#D50856; color:#fff; font-size:9.5px; font-weight:700; border-radius:4px;">📋 Partes (2)</span>
            <span style="padding:4px 8px; background:#F7F7F7; border:1px solid #ddd; font-size:9.5px; font-weight:700; border-radius:4px;">🏢 Clientes (1)</span>
            <span style="padding:4px 8px; background:#F7F7F7; border:1px solid #ddd; font-size:9.5px; font-weight:700; border-radius:4px;">🖨 Parque (0)</span>
            <span style="padding:4px 8px; background:#ECFEFF; border:1px solid #A5F3FC; color:#155E75; font-size:9.5px; font-weight:700; border-radius:4px;">📦 Envíos consumibles (1)</span>
            <span style="padding:4px 8px; background:#F7F7F7; border:1px solid #ddd; font-size:9.5px; font-weight:700; border-radius:4px;">🏷 Productos (1)</span>
            <span style="padding:4px 8px; background:#F7F7F7; border:1px solid #ddd; font-size:9.5px; font-weight:700; border-radius:4px;">👤 Usuarios (0)</span>
            <span style="padding:4px 8px; background:#F7F7F7; border:1px solid #ddd; font-size:9.5px; font-weight:700; border-radius:4px;">📎 Adjuntos (1)</span>
            <span style="padding:4px 8px; background:#F7F7F7; border:1px solid #ddd; font-size:9.5px; font-weight:700; border-radius:4px;">📝 Notas (0)</span>
            <div class="pin" style="top:-10px; right:-8px;">1</div>
          </div>

          <div style="display:grid; grid-template-columns:1fr 1fr; gap:12px;">
            <!-- Card 1: Project Incident -->
            <div class="card" style="display:flex; flex-direction:column; justify-content:space-between; position:relative;">
              <div style="padding:11px 13px;">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:5px;">
                  <div style="display:flex; gap:4px; flex-wrap:wrap;">
                    <span class="badge b-navy">📋 PARTE</span>
                    <span class="badge b-warn">INCIDENCIA</span>
                    <span class="badge b-petrol">PROJECT</span>
                  </div>
                  <span class="badge b-grey">🕒 Se borra en 24 días</span>
                </div>
                <div style="font-size:13.5px; font-weight:800; margin-top:6px;">VS-2026-0140</div>
                <div style="font-size:10.5px; font-weight:600; color:#353740;">Aula 4 · Colegio Ejemplo Sur</div>
                <div style="font-size:9.5px; color:#666; margin-top:2px;">Silla giratoria con pistón hidráulico roto · Sin S/N</div>
                <div style="font-size:9.5px; color:#012067; font-weight:700; margin-top:5px;">Ver ficha e historial del parte ↗</div>
              </div>
              <div style="background:rgba(212,0,0,0.06); border-top:1px solid rgba(212,0,0,0.2); padding:8px 12px; display:flex; justify-content:space-between; align-items:center;">
                <div style="font-size:9px; color:#D40000; font-weight:700;">Eliminado por Coord. Project · Motivo: Duplicado</div>
                <div style="display:flex; gap:5px;">
                  <span class="btn btn-ghost" style="padding:3px 8px; font-size:9.5px;">↻ Restaurar</span>
                  <span class="btn" style="background:#D40000; color:#fff; padding:3px 6px; font-size:9.5px;">🗑</span>
                </div>
              </div>
              <div class="pin p-navy" style="top:38px; right:10px;">2</div>
            </div>

            <!-- Card 2: Consumable Shipment -->
            <div class="card" style="display:flex; flex-direction:column; justify-content:space-between; position:relative;">
              <div style="padding:11px 13px;">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:5px;">
                  <div style="display:flex; gap:4px; flex-wrap:wrap;">
                    <span class="badge" style="background:#ECFEFF; color:#155E75; border:1px solid #A5F3FC;">📦 ENVÍO CONSUMIBLE</span>
                    <span class="badge b-plum">TECH</span>
                  </div>
                  <span class="badge b-warn">🕒 Se borra en 5 días</span>
                </div>
                <div style="font-size:13.5px; font-weight:800; margin-top:6px;">Tóner Negro MX-60GTBA ×2</div>
                <div style="font-size:10.5px; font-weight:600; color:#353740;">Sharp MX-3050N (S/N 6506769900) · Colegio Inmaculada</div>
                <div style="font-size:9.5px; color:#666; margin-top:2px;">Alb. ALB-2026-099 · B/N 221.410 · Col 42.850</div>
                <div style="font-size:9px; color:#004876; font-weight:600; margin-top:5px;">ℹ Si la máquina está borrada, restaura primero el equipo.</div>
              </div>
              <div style="background:rgba(212,0,0,0.06); border-top:1px solid rgba(212,0,0,0.2); padding:8px 12px; display:flex; justify-content:space-between; align-items:center;">
                <div style="font-size:9px; color:#D40000; font-weight:700;">Eliminado por Felipe · 13/12/2026</div>
                <div style="display:flex; gap:5px;">
                  <span class="btn btn-ghost" style="padding:3px 8px; font-size:9.5px;">↻ Restaurar</span>
                  <span class="btn" style="background:#D40000; color:#fff; padding:3px 6px; font-size:9.5px;">🗑</span>
                </div>
              </div>
              <div class="pin" style="bottom:44px; right:12px;">3</div>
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
              <span style="font-size:11px; font-weight:800; color:#012067;">VS-2026-0045</span>
              <span class="badge b-plum">TECH</span> <span class="badge b-mag">• CXC</span> <span class="badge b-warn">• EN PROCESO</span>
              <div style="font-size:14px; font-weight:800; margin-top:2px;">Clínica Modelo Demo S.L.</div>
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
              <strong style="font-size:11px; color:#012067;">⚙ Nº DE SERIE Y LECTURA DE COPIAS (CXC)</strong>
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
            <div style="font-size:11px; font-weight:800; color:#012067; margin-bottom:6px;">
              📦 PIEZAS A UTILIZAR / REPUESTOS · AUTO-REGISTRO EN CATÁLOGO
            </div>
            <div style="display:grid; grid-template-columns:2fr 1fr 0.6fr 0.9fr; gap:6px; margin-bottom:6px;">
              <div class="input-mock" style="background:#fff; border-color:#012067;">Kit limpieza láser V2</div>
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
            <div style="background:#012067; color:#fff; padding:8px 10px; margin:-10px -10px 8px -10px; font-size:11px; font-weight:700;">← VS-2026-0045 · Móvil</div>
            <div class="card" style="padding:8px; margin-bottom:7px; font-size:10px;">
              <strong style="color:#012067;">Notas Técnicas (editables)</strong>
              <div style="color:#353740; margin-top:3px;">Sustituida unidad de fusión y probado alimentador. <span style="color:#666;">(Editado)</span></div>
            </div>
            <div class="card" style="padding:8px; margin-bottom:7px; font-size:10px;">
              <strong style="color:#012067;">Resolución del Parte *</strong>
              <div class="input-mock" style="margin-top:4px;">Equipo verificado con cliente.</div>
            </div>
            <div class="card" style="padding:8px; font-size:10px;">
              <strong style="color:#012067;">Firma Digital Cliente</strong>
              <div style="height:40px; border:1px dashed #ccc; background:#F7F7F7; display:flex; align-items:center; justify-content:center; color:#012067; font-style:italic; margin-top:4px;">✍ Firmado: Persona Contacto Demo</div>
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
    file: '08b_ficha_cotejo_firma_pdf.png',
    html: `
    <div class="canvas">
      <div class="win">
        <div class="win-bar">
          <div class="dots"><span class="dot" style="background:#EA7267"></span><span class="dot" style="background:#F59E0B"></span><span class="dot" style="background:#1A7A4A"></span></div>
          <span>Cotejo de Mercancía, Notas Editables, Firma Digital y PDF Dual</span>
          <span>VS-2026-0046</span>
        </div>
        <div style="padding:13px; display:grid; grid-template-columns:1fr 1fr; gap:13px;">
          <!-- Left: Cotejo de Mercancia + Notas Editables -->
          <div style="display:flex; flex-direction:column; gap:10px;">
            <div class="card" style="padding:11px 13px; border-left:4px solid #004876; position:relative;">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
                <strong style="font-size:11.5px; color:#012067;">📦 Cotejo de Mercancía por Albarán</strong>
                <span class="badge b-ok">✓ REALIZADO</span>
              </div>
              <div style="display:grid; grid-template-columns:1.1fr 0.9fr; gap:7px; margin-bottom:6px;">
                <div><span class="label-mock">Nº Albarán * (Obligatorio)</span><div class="input-mock" style="background:#fff; border-color:#1A7A4A;">ALB-2026-8834</div></div>
                <div><span class="label-mock">Bultos / Estado</span><div class="input-mock">2 / 2 bultos OK</div></div>
              </div>
              <div style="font-size:9.5px; color:#353740;">
                Añade tantos bloques como albaranes lleguen a obra. Sin el nº de albarán el sistema no permite marcar el cotejo como realizado.
              </div>
              <div class="pin p-navy" style="top:8px; right:96px;">1</div>
            </div>

            <div class="card" style="padding:11px 13px; position:relative;">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
                <strong style="font-size:11.5px; color:#012067;">📝 Notas Técnicas Editables + Adjuntos</strong>
                <span class="badge b-grey">Trazabilidad</span>
              </div>
              <div style="background:#F7F7F7; border:1px solid #DDD; padding:7px 9px; font-size:10px; margin-bottom:6px;">
                <strong>Técnico Demo 1</strong> <span style="color:#666;">· 11/12 10:15 · <em>Editado por Admin Demo</em></span><br/>
                Instaladas 2 pantallas interactivas de ejemplo en planta 1; comprobada red eléctrica y LAN.
                <div style="margin-top:4px; color:#012067; font-weight:700; font-size:9px;">✏ Editar nota &nbsp;·&nbsp; 🗑 Eliminar</div>
              </div>
              <div style="font-size:9.5px; color:#004876; font-weight:700;">
                📎 Pedido adjunto y Documentos de Interés (notifica al Coordinador)
              </div>
              <div class="pin" style="bottom:6px; right:10px;">2</div>
            </div>
          </div>

          <!-- Right: Firma Digital + PDF Dual -->
          <div style="display:flex; flex-direction:column; gap:10px;">
            <div class="card" style="padding:11px 13px; position:relative;">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
                <strong style="font-size:11.5px; color:#012067;">✍ Firma Digital del Cliente en Pantalla</strong>
                <span class="badge b-ok">FIRMADO</span>
              </div>
              <div style="height:82px; border:1.5px dashed #B6C2DA; background:#FAFAFC; display:flex; align-items:center; justify-content:center; margin-bottom:7px;">
                <svg width="210" height="58" viewBox="0 0 210 58" fill="none">
                  <path d="M18 42 C32 14, 48 14, 52 38 C56 48, 72 22, 86 30 C102 39, 118 18, 134 32 C146 42, 168 24, 192 28" stroke="#012067" stroke-width="2.8" stroke-linecap="round" fill="none"/>
                </svg>
              </div>
              <div style="display:grid; grid-template-columns:1.4fr 0.6fr; gap:7px; align-items:end;">
                <div><span class="label-mock">Nombre y apellidos del firmante</span><div class="input-mock">Contacto Ejemplo (Dirección)</div></div>
                <span class="btn btn-out" style="padding:6px; font-size:9.5px;">↺ Repetir</span>
              </div>
              <div class="pin" style="top:7px; right:82px;">3</div>
            </div>

            <div class="card" style="padding:11px 13px; border-left:4px solid #D50856; position:relative;">
              <strong style="font-size:11.5px; color:#012067;">📄 Generación de Parte PDF Dual</strong>
              <div style="font-size:9.5px; color:#353740; margin:5px 0 8px 0;">
                Elige la versión adecuada según quién vaya a recibir el parte en PDF:
              </div>
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
                <span class="btn btn-navy" style="padding:7px; font-size:9.5px;">📄 PDF Cliente (Limpio)</span>
                <span class="btn btn-out" style="padding:7px; font-size:9.5px;">🔒 PDF Interno (Completo)</span>
              </div>
              <div class="pin p-navy" style="top:8px; right:8px;">4</div>
            </div>
          </div>
        </div>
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
          <!-- Calendar grid with completed historical task + continuous bar + hover popover -->
          <div class="card" style="position:relative;">
            <div style="padding:6px 10px; background:#fff; border-bottom:1px solid #E1E1E1; display:flex; justify-content:space-between; align-items:center; font-size:9.5px;">
              <strong style="color:#012067;">Histórico conservado en meses anteriores</strong>
              <span class="badge b-ok">☑ Mostrar finalizados</span>
            </div>
            <div style="display:grid; grid-template-columns:repeat(7,1fr); background:#F7F7F7; border-top:3px solid #012067; border-bottom:1px solid #E1E1E1; text-align:center; font-size:9.5px; font-weight:800; color:#012067; padding:6px 0;">
              <div>LUN</div><div>MAR</div><div>MIÉ</div><div>JUE</div><div>VIE</div><div>SÁB</div><div>DOM</div>
            </div>
            <div style="display:grid; grid-template-columns:repeat(7,1fr);">
              <div style="height:88px; border-right:1px solid #eee; border-bottom:1px solid #eee; padding:4px; font-size:10px; font-weight:700;">
                14
                <div style="background:#ECFDF5; border:1px solid #A7F3D0; color:#166534; font-size:7.5px; font-weight:700; padding:3px 3px; margin-top:4px; border-radius:3px; line-height:1.25;">✓ VS-0041<br/><span style="text-decoration:line-through; font-weight:600;">Completada</span></div>
              </div>
              <div style="height:88px; border-right:1px solid #eee; border-bottom:1px solid #eee; padding:4px; font-size:10px; font-weight:700; position:relative;">
                15
                <div style="background:#004876; color:#fff; font-size:8.5px; font-weight:700; padding:3px 5px; margin-top:5px; margin-right:-5px; border-radius:3px 0 0 3px; white-space:nowrap;">09:00 · VS-2026-0046 [1/3]</div>
              </div>
              <div style="height:88px; border-right:1px solid #eee; border-bottom:1px solid #eee; padding:4px; font-size:10px; font-weight:700; background:rgba(207,9,94,0.04); box-shadow:inset 0 0 0 2px #D50856; position:relative;">
                16
                <div style="background:#004876; color:#fff; font-size:8.5px; font-weight:700; padding:3px 5px; margin-top:5px; margin-left:-5px; margin-right:-5px; white-space:nowrap;">[2/3] Centro Formativo Ejemplo</div>
              </div>
              <div style="height:88px; border-right:1px solid #eee; border-bottom:1px solid #eee; padding:4px; font-size:10px; font-weight:700;">
                17
                <div style="background:#004876; color:#fff; font-size:8.5px; font-weight:700; padding:3px 5px; margin-top:5px; margin-left:-5px; border-radius:0 3px 3px 0; white-space:nowrap;">[3/3] Fin montaje</div>
              </div>
              <div style="height:88px; border-right:1px solid #eee; border-bottom:1px solid #eee; padding:4px; font-size:10px; font-weight:700;">
                18
                <div style="border:1px dashed #D50856; background:#FCE7F1; color:#D50856; font-size:8.5px; font-weight:700; padding:2px 4px; margin-top:5px;">Objetivo VS-0045</div>
              </div>
              <div style="height:88px; border-right:1px solid #eee; border-bottom:1px solid #eee; padding:4px; font-size:10px; color:#999;">19</div>
              <div style="height:88px; border-bottom:1px solid #eee; padding:4px; font-size:10px; color:#999;">20</div>
            </div>

            <!-- Hover Popover preview -->
            <div style="margin:10px; background:#fff; border:1px solid #012067; border-radius:8px; box-shadow:0 8px 22px rgba(0,0,0,0.18); padding:9px 11px; position:relative;">
              <div style="display:flex; justify-content:space-between; border-bottom:1px solid #eee; padding-bottom:4px; margin-bottom:5px; font-size:10.5px;">
                <strong style="color:#012067;">👁 Vista rápida · Miércoles 16 dic (hover PC / toque móvil)</strong>
                <span class="badge b-petrol">1 evento</span>
              </div>
              <div style="font-size:10px;">
                <strong>VS-2026-0046</strong> · <span class="badge b-petrol">MONTAJE · DÍA 2/3</span> · <strong>Centro Formativo Ejemplo</strong><br/>
                <span style="color:#666;">Técnico: Técnico Demo 2 · 09:00 · 3 días asignados (15–17 dic)</span>
              </div>
              <div class="pin" style="top:-10px; right:8px;">2</div>
            </div>
            <div class="pin p-navy" style="top:118px; left:220px;">1</div>
          </div>

          <!-- Right: Unified installation card + .ics -->
          <div style="display:flex; flex-direction:column; gap:10px;">
            <div class="card" style="border-left:5px solid #012067; position:relative;">
              <div style="padding:10px 12px;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                  <div><strong style="font-size:10.5px; color:#012067;">VS-2026-0102</strong> <span class="badge b-plum">TECH</span></div>
                  <span class="badge b-grey">PENDIENTE</span>
                </div>
                <div style="font-size:13px; font-weight:800; margin-top:3px;">Oficinas Corporativas Demo</div>
                <div style="font-size:10px; color:#004876; font-weight:600; margin-top:2px;">Panel 75" + Soporte pared</div>
                <div style="font-size:9.5px; color:#666; margin-top:5px;"><span class="avatar" style="background:#5E3654;">T1</span> Técnico Demo 1</div>
              </div>
              <div style="background:rgba(207,9,94,0.08); border-top:1px solid rgba(207,9,94,0.22); padding:7px 10px; display:flex; justify-content:space-between; align-items:center;">
                <span style="font-size:9.5px; font-weight:700; color:#D50856;">Sin fecha acordada</span>
                <span class="btn btn-navy" style="padding:4px 7px; font-size:9.5px;">📅 Asignar fechas</span>
              </div>
              <div class="pin" style="bottom:6px; left:112px;">3</div>
            </div>

            <div class="card" style="padding:10px 12px; position:relative;">
              <strong style="font-size:10.5px; color:#012067;">Planificación Multi-Día y Exportación</strong>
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
    file: '09b_catalogo_informes_sat.png',
    html: `
    <div class="canvas">
      <div class="win">
        <div class="win-bar">
          <div class="dots"><span class="dot" style="background:#EA7267"></span><span class="dot" style="background:#F59E0B"></span><span class="dot" style="background:#1A7A4A"></span></div>
          <span>Catálogo de Productos / Servicios (/parts) e Informes SAT (/reports)</span>
          <span>VistaSatPRO</span>
        </div>
        <div style="padding:13px; display:grid; grid-template-columns:1fr 1fr; gap:13px;">
          <!-- Left: Catalogo /parts -->
          <div class="card" style="padding:11px 13px; position:relative;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:7px;">
              <strong style="font-size:11.5px; color:#012067;">📦 Catálogo de Productos / Servicios</strong>
              <span class="btn btn-mag" style="padding:4px 8px; font-size:9px;">+ Añadir al catálogo</span>
            </div>
            <div class="input-mock" style="background:#fff; margin-bottom:8px; font-size:10px; color:#777;">🔍 Buscar por nombre, referencia o categoría...</div>
            <div style="display:flex; flex-direction:column; gap:6px; margin-bottom:8px;">
              <div style="border:1px solid #E5E7EB; padding:6px 9px; display:flex; justify-content:space-between; align-items:center; font-size:10px;">
                <div><strong>Kit limpieza láser V2</strong> <span class="badge b-plum">TECH</span><br/><span style="color:#666; font-size:9px;">Ref: KIT-LV2 · Auto-registrado desde CXC</span></div>
                <strong style="color:#012067;">48,00 €</strong>
              </div>
              <div style="border:1px solid #E5E7EB; padding:6px 9px; display:flex; justify-content:space-between; align-items:center; font-size:10px;">
                <div><strong>Panel Interactivo SMART 75"</strong> <span class="badge b-petrol">PROJECT</span><br/><span style="color:#666; font-size:9px;">Ref: SMT-75PRO · Audiovisual</span></div>
                <strong style="color:#012067;">2.190,00 €</strong>
              </div>
            </div>
            <div style="background:#ECFDF5; border-left:3px solid #1A7A4A; padding:6px 8px; font-size:9.5px; color:#0F3B24;">
              <strong>✓ Sin duplicados:</strong> Tech y Project tienen catálogos separados y cualquier producto escrito a mano en un parte se da de alta solo aquí.
            </div>
            <div class="pin" style="top:42px; right:10px;">1</div>
            <div class="pin p-navy" style="bottom:8px; right:10px;">2</div>
          </div>

          <!-- Right: Centro Analítico Informes SAT /reports -->
          <div class="card" style="padding:11px 13px; border-left:4px solid #012067; position:relative; overflow:visible;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
              <strong style="font-size:11.5px; color:#012067;">📊 Centro Analítico (/reports)</strong>
              <span class="badge b-navy">5 Pestañas · Coord./Admin</span>
            </div>
            <!-- 5 Interactive Tabs -->
            <div style="display:flex; gap:3px; margin-bottom:7px; flex-wrap:wrap; font-size:8px; font-weight:700;">
              <span style="background:#012067; color:#fff; padding:2px 5px; border-radius:3px;">Resumen</span>
              <span style="background:#F3F4F6; border:1px solid #ddd; padding:2px 5px; border-radius:3px;">Equipo (Donuts)</span>
              <span style="background:#F3F4F6; border:1px solid #ddd; padding:2px 5px; border-radius:3px;">Clientes/Parque</span>
              <span style="background:#F3F4F6; border:1px solid #ddd; padding:2px 5px; border-radius:3px;">Instalaciones</span>
              <span style="background:#F3F4F6; border:1px solid #ddd; padding:2px 5px; border-radius:3px;">Costes</span>
            </div>
            <!-- Mini Donut + KPIs -->
            <div style="display:grid; grid-template-columns:82px 1fr; gap:8px; align-items:center; margin-bottom:8px; position:relative;">
              <div style="background:#F7F7F7; border:1px solid #DDD; border-radius:6px; padding:6px; text-align:center;">
                <div style="width:48px; height:48px; border-radius:50%; margin:0 auto; background:conic-gradient(#1A7A4A 0% 68%, #D50856 68% 100%); display:flex; align-items:center; justify-content:center;">
                  <div style="width:30px; height:30px; border-radius:50%; background:#fff; display:flex; align-items:center; justify-content:center; font-size:8.5px; font-weight:800; color:#012067;">68%</div>
                </div>
                <div style="font-size:7.5px; font-weight:700; color:#353740; margin-top:2px;">Cierres / Carga</div>
              </div>
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:5px;">
                <div style="background:#ECFDF5; border:1px solid #A7F3D0; padding:5px; text-align:center;">
                  <div style="font-size:7.5px; font-weight:800; color:#1A7A4A;">EN PLAZO (SLA)</div>
                  <div style="font-size:13px; font-weight:800; color:#1A7A4A;">94%</div>
                </div>
                <div style="background:#EFF6FF; border:1px solid #BFDBFE; padding:5px; text-align:center;">
                  <div style="font-size:7.5px; font-weight:800; color:#004876;">MEDIA CIERRE</div>
                  <div style="font-size:13px; font-weight:800; color:#004876;">3,4 h</div>
                </div>
                <div style="grid-column:span 2; background:#FDF2F8; border:1px solid #F4B9D4; padding:4px 6px; font-size:8.5px; color:#58062B; font-weight:700;">
                  ✨ 5 Plantillas PDF Extensas (Maestro, Cliente 360º, Parque, Equipo, Inst.)
                </div>
              </div>
              <div class="pin" style="top:-10px; right:-8px;">3</div>
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px; position:relative;">
              <span class="btn btn-out" style="padding:6px 4px; font-size:8.8px; border-color:#1A7A4A; color:#1A7A4A;">📊 Excel Multi-Hoja (.xlsx)</span>
              <span class="btn btn-mag" style="padding:6px 4px; font-size:8.8px;">📄 Estudio PDF (5 plantillas)</span>
              <div class="pin p-navy" style="bottom:-10px; right:-8px;">4</div>
            </div>
          </div>
        </div>
      </div>
    </div>`
  },
  {
    file: '10a_equipo_roles_permisos.png',
    html: `
    <div class="canvas">
      <div class="win">
        <div class="win-bar">
          <div class="dots"><span class="dot" style="background:#EA7267"></span><span class="dot" style="background:#F59E0B"></span><span class="dot" style="background:#1A7A4A"></span></div>
          <span>Equipo y Roles (/users) + Preferencias de Notificación por Usuario</span>
          <span>VistaSatPRO</span>
        </div>
        <div style="padding:13px; display:grid; grid-template-columns:1.1fr 0.9fr; gap:13px;">
          <!-- Left: Users + Presence + Delete -->
          <div class="card" style="padding:11px 13px; position:relative;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
              <strong style="font-size:11.5px; color:#012067;">👥 Equipo y Presencia en Vivo (/users)</strong>
              <span class="btn btn-mag" style="padding:4px 8px; font-size:9px;">+ Nuevo Usuario</span>
            </div>
            <div style="display:flex; flex-direction:column; gap:6px; margin-bottom:8px;">
              <div style="border:1px solid #E5E7EB; padding:6px 9px; display:flex; justify-content:space-between; align-items:center; font-size:10px;">
                <div style="display:flex; align-items:center; gap:7px;">
                  <span style="width:8px; height:8px; border-radius:50%; background:#1A7A4A; display:inline-block;"></span>
                  <span class="avatar" style="background:#012067;">AD</span>
                  <div><strong>Admin Demo</strong> <span class="badge b-mag">ADMIN</span><br/><span style="color:#666; font-size:9px;">En línea ahora · Acceso Global 360°</span></div>
                </div>
                <span style="font-size:9px; color:#012067; font-weight:700;">🔑 Clave</span>
              </div>
              <div style="border:1px solid #E5E7EB; padding:6px 9px; display:flex; justify-content:space-between; align-items:center; font-size:10px;">
                <div style="display:flex; align-items:center; gap:7px;">
                  <span style="width:8px; height:8px; border-radius:50%; background:#1A7A4A; display:inline-block;"></span>
                  <span class="avatar" style="background:#5E3654;">CD</span>
                  <div><strong>Coord. Demo</strong> <span class="badge b-plum">COORD TECH</span><br/><span style="color:#666; font-size:9px;">Hereda historial completo de Tech</span></div>
                </div>
                <span style="font-size:9px; color:#D40000; font-weight:700;">🗑 Baja Admin</span>
              </div>
              <div style="border:1px solid #E5E7EB; padding:6px 9px; display:flex; justify-content:space-between; align-items:center; font-size:10px;">
                <div style="display:flex; align-items:center; gap:7px;">
                  <span style="width:8px; height:8px; border-radius:50%; background:#9B9B9B; display:inline-block;"></span>
                  <span class="avatar" style="background:#004876;">T2</span>
                  <div><strong>Técnico Demo 2</strong> <span class="badge b-petrol">TÉC. PROJECT</span><br/><span style="color:#666; font-size:9px;">Solo ve Montajes y Tareas Project</span></div>
                </div>
                <span style="font-size:9px; color:#012067; font-weight:700;">✏ Editar</span>
              </div>
            </div>
            <div style="background:#EFF6FF; border-left:3px solid #012067; padding:6px 8px; font-size:9.5px; color:#1E3A8A;">
              <strong>✓ Herencia y Baja Segura:</strong> Un nuevo Coordinador hereda todos los partes previos de su área; solo el Admin puede eliminar cuentas definitivamente conservando el historial de partes.
            </div>
            <div class="pin" style="top:42px; left:6px;">1</div>
            <div class="pin p-navy" style="bottom:48px; right:8px;">2</div>
          </div>

          <!-- Right: Notification Preferences -->
          <div class="card" style="padding:11px 13px; border-left:4px solid #D50856; position:relative;">
            <strong style="font-size:11.5px; color:#012067;">⚙ Preferencias de Notificación por Rol</strong>
            <div style="font-size:9.5px; color:#666; margin:4px 0 8px 0;">
              Configurables por el propio usuario o por Coordinador / Admin en la pestaña <em>Notificaciones y Push</em>:
            </div>
            <div style="display:flex; flex-direction:column; gap:6px; font-size:9.8px;">
              <div style="background:#F7F7F7; border:1px solid #E5E7EB; padding:6px 9px; display:flex; justify-content:space-between;">
                <span>Nuevos partes y asignaciones en mi área</span>
                <strong style="color:#1A7A4A;">ON · App + Push</strong>
              </div>
              <div style="background:#F7F7F7; border:1px solid #E5E7EB; padding:6px 9px; display:flex; justify-content:space-between;">
                <span>Cambios de Admin o Técnicos en partes</span>
                <strong style="color:#1A7A4A;">ON · Coord.</strong>
              </div>
              <div style="background:#F7F7F7; border:1px solid #E5E7EB; padding:6px 9px; display:flex; justify-content:space-between;">
                <span>Nuevos Documentos de Interés adjuntos</span>
                <strong style="color:#1A7A4A;">ON · Inmediato</strong>
              </div>
              <div style="background:#F7F7F7; border:1px solid #E5E7EB; padding:6px 9px; display:flex; justify-content:space-between;">
                <span>Resumen Matutino Laborable (08:00)</span>
                <strong style="color:#012067;">ON · 08:00 CET</strong>
              </div>
            </div>
            <div style="margin-top:8px; font-size:9px; color:#666;">
              * Regla anti-ruido: nunca se envían autonotificaciones por acciones propias.
            </div>
            <div class="pin" style="top:8px; right:8px;">3</div>
            <div class="pin p-navy" style="bottom:8px; right:8px;">4</div>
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
          <!-- Notifications Center Renovado -->
          <div style="display:flex; flex-direction:column; gap:10px;">
            <div class="card" style="padding:11px 13px; position:relative; overflow:visible;">
              <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #eee; padding-bottom:5px; margin-bottom:7px;">
                <span style="font-size:11px; font-weight:800; color:#012067;">🔔 Centro Renovado (/notifications)</span>
                <div style="display:flex; gap:4px;">
                  <span class="badge b-warn">⏸ Posponer Push</span>
                  <span class="badge b-danger">🗑 Borrar leídas</span>
                </div>
              </div>
              <div style="display:flex; flex-direction:column; gap:6px; font-size:9.5px;">
                <div style="background:#ECFEFF; border-left:3px solid #0891B2; padding:5px 8px;">
                  <strong>📦 Envío de consumibles registrado</strong><br/>
                  <span style="color:#555;">Sharp MX-3050N · Tóner Negro ×2 · Alb. ALB-2026-099 (aviso a Tech/Admin).</span>
                </div>
                <div style="background:#FDF2F8; border-left:3px solid #D50856; padding:5px 8px;">
                  <strong>💬 Mención @Técnico en VS-2026-0045</strong><br/>
                  <span style="color:#555;">Popover PC / Bottom Sheet móvil en tiempo real (Realtime).</span>
                </div>
                <div style="background:#EFF6FF; border-left:3px solid #004876; padding:5px 8px;">
                  <strong>☀ Resumen Matutino (08:00 L–V)</strong> · <span style="color:#666;">Limpieza automática de leídas &gt; 15 días.</span>
                </div>
              </div>
              <div class="pin" style="top:-10px; right:-8px;">1</div>
            </div>
          </div>

          <!-- Profile Accordion + Security Backup AES-256 + Manual PDF + PWA -->
          <div style="display:flex; flex-direction:column; gap:8px;">
            <div class="card" style="padding:10px 13px; position:relative;">
              <div style="font-size:11px; font-weight:800; color:#012067; border-bottom:1px solid #eee; padding-bottom:4px; margin-bottom:6px;">
                🔒 Mi Perfil en Acordeón y Seguridad Admin
              </div>
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px; margin-bottom:7px; font-size:9px;">
                <div style="background:#F7F7F7; border:1px solid #ddd; padding:5px 7px; border-radius:4px;"><strong>🛡 Auditoría de Seguridad</strong><br/><span style="color:#666;">Log inmutable (solo Admin)</span></div>
                <div style="background:#ECFDF5; border:1px solid #A7F3D0; padding:5px 7px; border-radius:4px;"><strong>🔐 Backup AES-256-GCM</strong><br/><span style="color:#166534;">Exportación JSON cifrada</span></div>
              </div>
              <div style="display:flex; gap:6px;">
                <span class="btn btn-navy" style="padding:5px 9px; font-size:9.5px;">↗ Abrir Manual (PDF)</span>
                <span class="btn btn-out" style="padding:5px 9px; font-size:9.5px;">⬇ Descargar PDF</span>
              </div>
              <div class="pin" style="bottom:6px; right:10px;">2</div>
            </div>

            <div class="card" style="padding:9px 13px; display:flex; justify-content:space-between; align-items:center; position:relative;">
              <div style="font-size:9.5px;">
                <strong style="color:#012067;">📱 App Móvil (PWA) y Modo Offline</strong><br/>
                <span style="color:#666;">Menos scroll, bottom sheets suaves y Push en Android/iOS.</span>
              </div>
              <span class="btn btn-mag" style="padding:5px 9px; font-size:9.5px;">Instalar App</span>
              <div class="pin p-navy" style="bottom:6px; right:104px;">3</div>
            </div>
          </div>
        </div>
      </div>
    </div>`
  },
  {
    file: '07b_movil_incidencia_project_auditoria.png',
    html: `
    <div class="canvas" style="display:grid; grid-template-columns: 274px 1fr; gap: 16px; align-items: stretch;">
      <!-- Left: Smartphone view of Project Furniture Incident -->
      <div class="phone-shell" style="position:relative; width:274px;">
        <div class="phone-screen" style="justify-content:space-between;">
          <div>
            <div style="background:#012067; color:#fff; padding:9px 11px;">
              <div style="display:flex; justify-content:space-between; align-items:center;">
                <strong style="font-size:11.5px;">VS-2026-0142</strong>
                <span class="badge" style="background:#D97706; color:#fff; border:none; font-size:8px;">INCIDENCIA</span>
              </div>
              <div style="font-size:10.5px; font-weight:700; margin-top:2px;">Colegio Ejemplo Norte</div>
              <div style="display:flex; gap:4px; margin-top:4px; font-size:8.5px;">
                <span style="background:rgba(255,255,255,0.18); padding:1px 5px; border-radius:3px;">PROJECT</span>
                <span style="background:#1A7A4A; padding:1px 5px; border-radius:3px;">🔗 Enlace cliente</span>
              </div>
            </div>
            <!-- Compact mobile tabs -->
            <div style="display:grid; grid-template-columns:repeat(3,1fr); background:#fff; border-bottom:1px solid #ddd; font-size:9px; font-weight:700; text-align:center;">
              <div style="padding:6px 2px; color:#012067; border-bottom:2px solid #D50856;">Resumen</div>
              <div style="padding:6px 2px; color:#666;">Trabajo</div>
              <div style="padding:6px 2px; color:#666;">Historial</div>
            </div>
            <div style="padding:8px; display:flex; flex-direction:column; gap:6px;">
              <div style="background:#FFFBEB; border:1px solid #FCD34D; border-radius:6px; padding:6px 8px; font-size:9px;">
                <strong style="color:#92400E;">🪑 Artículos afectados (sin S/N)</strong>
                <div style="color:#353740; margin-top:2px;">• Mesa reunión 240×120 (×1)<br/>• Silla ergonómica negra (×2)</div>
              </div>
              <div style="background:#fff; border:1px solid #ddd; border-radius:6px; padding:6px 8px; font-size:9px;">
                <strong style="color:#012067;">💬 Chat Interno (1)</strong>
                <div style="color:#555; margin-top:2px;">Coord.: "Recibido albarán sustitución."</div>
              </div>
              <div style="background:#FDF2F8; border:1px solid #D50856; border-radius:6px; padding:6px 8px; font-size:8.5px;">
                <strong style="color:#012067;">Modal corporativo ConfirmModal</strong>
                <div style="color:#555; margin-top:1px;">Aviso de cambios sin guardar con estilo VistaSatPRO (sin alertas nativas).</div>
              </div>
            </div>
          </div>
          <div style="background:#fff; border-top:1px solid #ddd; padding:6px; display:grid; grid-template-columns:1fr 1fr 1fr; gap:4px; font-size:8.5px; font-weight:700; text-align:center;">
            <span style="background:#F7F7F7; border:1px solid #ddd; padding:4px; border-radius:3px;">✍ Firma</span>
            <span style="background:#F7F7F7; border:1px solid #ddd; padding:4px; border-radius:3px;">📄 PDF</span>
            <span style="background:#D50856; color:#fff; padding:4px; border-radius:3px;">✓ Cerrar</span>
          </div>
        </div>
        <div class="pin" style="top:38px; right:-8px;">1</div>
        <div class="pin p-navy" style="bottom:86px; left:-8px;">2</div>
      </div>

      <!-- Right: Renewed Audit History + Next-Level Security -->
      <div class="win" style="display:flex; flex-direction:column;">
        <div class="win-bar">
          <div class="dots"><span class="dot" style="background:#EA7267"></span><span class="dot" style="background:#F59E0B"></span><span class="dot" style="background:#1A7A4A"></span></div>
          <span>Auditoría Renovada de Partes y Seguridad de Siguiente Nivel</span>
          <span>VistaSatPRO</span>
        </div>
        <div style="padding:14px; display:flex; flex-direction:column; gap:11px; flex:1;">
          <div class="card" style="padding:11px 13px; position:relative; overflow:visible;">
            <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #eee; padding-bottom:5px; margin-bottom:7px;">
              <strong style="font-size:11.5px; color:#012067;">🕘 Historial de Auditoría Renovado (Limpio)</strong>
              <span class="badge b-ok">Nombres reales</span>
            </div>
            <div style="display:flex; flex-direction:column; gap:5px; font-size:9.8px;">
              <div style="border-left:3px solid #D97706; padding:4px 8px; background:#FFFBEB;">
                <strong>Estado cambiado:</strong> En Proceso → <span class="badge b-ok">Completada</span> · <span style="color:#666;">Por Ana Project · 18/12 11:20</span>
              </div>
              <div style="border-left:3px solid #012067; padding:4px 8px; background:#F8FAFC;">
                <strong>Enlace de seguimiento cliente generado</strong> (caduca en 30 días) · <span style="color:#666;">Por Admin Demo · 17/12 16:45</span>
              </div>
              <div style="border-left:3px solid #004876; padding:4px 8px; background:#F0F6FA;">
                <strong>Nota técnica añadida</strong> · <span style="color:#666;">Por Felipe Técnico · 17/12 13:56 (sin ruido de descargas PDF)</span>
              </div>
            </div>
            <div class="pin" style="top:-10px; right:-8px;">3</div>
          </div>

          <div class="card" style="padding:11px 13px; border-left:4px solid #D50856; position:relative;">
            <strong style="font-size:11.5px; color:#012067; display:block; margin-bottom:6px;">🛡 Blindaje de Seguridad (Nivel Corporativo)</strong>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; font-size:9.5px;">
              <div style="background:#F7F7F7; border:1px solid #ddd; padding:7px 9px; border-radius:4px;">
                <strong style="color:#012067;">Log Inmutable de Seguridad</strong><br/>
                <span style="color:#555;">Registra accesos, bajas, restauraciones, purgas y exportaciones (solo Admin).</span>
              </div>
              <div style="background:#ECFDF5; border:1px solid #A7F3D0; padding:7px 9px; border-radius:4px;">
                <strong style="color:#166534;">Backup Global AES-256-GCM</strong><br/>
                <span style="color:#166534;">Copia JSON cifrada con contraseña personal antes de salir del navegador.</span>
              </div>
              <div style="background:#EFF6FF; border:1px solid #BFDBFE; padding:7px 9px; border-radius:4px;">
                <strong style="color:#004876;">Caducidad en Enlaces Cliente</strong><br/>
                <span style="color:#353740;">Enlaces públicos de solo lectura con expiración y revocación en 1 clic.</span>
              </div>
              <div style="background:#FDF2F8; border:1px solid #F4B9D4; padding:7px 9px; border-radius:4px;">
                <strong style="color:#9D174D;">API / SSR y CSP Endurecidos</strong><br/>
                <span style="color:#353740;">Rate-limiting, validación Zod estricta y cabeceras HTTP de seguridad.</span>
              </div>
            </div>
            <div class="pin p-navy" style="top:8px; right:8px;">4</div>
          </div>
        </div>
      </div>
    </div>`
  },
  {
    file: '10b_parque_consumibles_tarjetas.png',
    html: `
    <div class="canvas">
      <div class="win">
        <div class="win-bar">
          <div class="dots"><span class="dot" style="background:#EA7267"></span><span class="dot" style="background:#F59E0B"></span><span class="dot" style="background:#1A7A4A"></span></div>
          <span>Parque / Reparaciones 2.0 (/equipment) · Tarjetas Operativas y Envíos de Consumibles</span>
          <span>Tech / Admin</span>
        </div>
        <div style="padding:13px; display:grid; grid-template-columns:1.08fr 0.92fr; gap:13px;">
          <!-- Left: Two Operational Cards (CXC + Repair) -->
          <div style="display:flex; flex-direction:column; gap:10px;">
            <!-- CXC Operational Card -->
            <div class="card" style="border-left:4px solid #D50856; padding:10px 12px; position:relative; overflow:visible;">
              <div style="display:flex; justify-content:space-between; align-items:flex-start;">
                <div>
                  <div style="display:flex; gap:4px; flex-wrap:wrap; align-items:center;">
                    <span class="badge" style="background:#012067; color:#fff; border:none;">S/N 6506769900</span>
                    <span class="badge b-mag">CXC</span>
                    <span class="badge b-ok">ACTIVO</span>
                    <span class="badge b-petrol">📝 Nota</span>
                  </div>
                  <div style="font-size:13px; font-weight:800; margin-top:4px;">Sharp MX-3050N</div>
                  <div style="font-size:9.5px; color:#555;">🏢 Colegio Inmaculada · Córdoba · 📍 Planta 1</div>
                </div>
                <span class="badge b-navy">2 partes</span>
              </div>
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:7px; margin:8px 0;">
                <div style="background:#F7F7F7; border:1px solid #E2E4EA; border-radius:4px; padding:6px 8px;">
                  <div style="display:flex; justify-content:space-between; font-size:8px; font-weight:800; color:#012067;"><span>⏱ ÚLT. CONTADOR</span><span>12/12/26</span></div>
                  <div style="font-size:12px; font-weight:800;">221.410 <span style="font-size:8px; color:#666;">copias</span> <span style="font-size:8px; color:#004876;">~4.800/mes</span></div>
                  <div style="font-size:8px; color:#666;">B/N 178.560 · Col 42.850</div>
                </div>
                <div style="background:#F7F7F7; border:1px solid #E2E4EA; border-radius:4px; padding:6px 8px;">
                  <div style="display:flex; justify-content:space-between; font-size:8px; font-weight:800; color:#004876;"><span>📦 ÚLT. SUMINISTRO</span><span>15/12/26</span></div>
                  <div style="font-size:9.5px; font-weight:800;">Tóner Negro MX-60 ×2</div>
                  <div style="font-size:8px; color:#666;">Alb. ALB-2026-099 · 5 ud. hist.</div>
                </div>
              </div>
              <div style="border-top:1px solid #eee; padding-top:6px; display:flex; justify-content:space-between; align-items:center; font-size:9.5px;">
                <span style="font-weight:800;"><span style="color:#D50856;">CXC: 1</span> &nbsp; <span style="color:#012067;">RMA: 1</span> &nbsp; <span style="color:#004876;">Envíos: 2</span></span>
                <div style="display:flex; gap:6px; align-items:center;">
                  <span class="btn" style="background:#E6ECF8; color:#012067; border:1px solid #BFCDE8; padding:3px 7px; font-size:9px;">📦 + Consumible</span>
                  <strong style="color:#012067;">Ver ficha ›</strong>
                </div>
              </div>
              <div class="pin" style="bottom:-10px; right:196px;">1</div>
            </div>

            <!-- Repair Operational Card -->
            <div class="card" style="border-left:4px solid #D97706; padding:10px 12px; position:relative; overflow:visible;">
              <div style="display:flex; justify-content:space-between; align-items:flex-start;">
                <div>
                  <div style="display:flex; gap:4px; align-items:center;">
                    <span class="badge" style="background:#012067; color:#fff; border:none;">S/N 8841200-AB</span>
                    <span class="badge b-navy">REP</span>
                    <span class="badge b-warn">1 ABIERTA</span>
                  </div>
                  <div style="font-size:13px; font-weight:800; margin-top:4px;">Proyector Epson EB-2250U</div>
                  <div style="font-size:9.5px; color:#555;">🏢 Academia Modelo · Sevilla</div>
                </div>
                <span class="badge b-navy">1 parte</span>
              </div>
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:7px; margin:7px 0; font-size:9px;">
                <div style="background:#F7F7F7; border:1px solid #E2E4EA; border-radius:4px; padding:5px 7px;">
                  <strong style="color:#012067;">🔧 ÚLT. INTERVENCIÓN</strong><br/>VS-2026-0131 · Lámpara agotada
                </div>
                <div style="background:#F7F7F7; border:1px solid #E2E4EA; border-radius:4px; padding:5px 7px;">
                  <strong style="color:#004876;">📦 ÚLT. SUMINISTRO</strong><br/>Lámpara ELPLP95 ×1 · RMA
                </div>
              </div>
              <div style="border-top:1px solid #eee; padding-top:6px; display:flex; justify-content:space-between; align-items:center; font-size:9.5px;">
                <span style="font-weight:800;"><span style="color:#D50856;">CXC: 0</span> &nbsp; <span style="color:#012067;">RMA: 1</span></span>
                <div style="display:flex; gap:6px; align-items:center;">
                  <span class="btn" style="background:#FCE7F1; color:#D50856; border:1px solid #F3B6D2; padding:3px 7px; font-size:9px;">🔧 + RMA</span>
                  <strong style="color:#012067;">Ver ficha ›</strong>
                </div>
              </div>
              <div class="pin p-navy" style="bottom:-10px; right:148px;">2</div>
            </div>
          </div>

          <!-- Right: Shipment Modal + Unified Supplies History -->
          <div style="display:flex; flex-direction:column; gap:10px;">
            <div class="card" style="padding:10px 12px; border-top:4px solid #D50856; position:relative;">
              <strong style="font-size:11px; color:#012067;">📦 Enviar Consumible / Pieza (Solo CXC)</strong>
              <div class="input-mock" style="background:#fff; margin:6px 0; font-size:9.5px;">🔍 Buscar en catálogo o crear referencia nueva...</div>
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px; font-size:9px; margin-bottom:5px;">
                <div class="input-mock">Alb.: ALB-2026-099</div>
                <div class="input-mock">Fecha: 18/12/2026</div>
              </div>
              <div style="background:#E6ECF8; border-radius:4px; padding:5px 7px; font-size:8.5px; color:#012067;">
                <strong>Último registro (12/12/26):</strong> B/N 178.560 · Color 42.850 · Total 221.410
              </div>
              <div class="pin" style="top:8px; right:8px;">3</div>
            </div>

            <div class="card" style="padding:10px 12px; position:relative; overflow:visible;">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
                <strong style="font-size:10.5px; color:#012067;">📜 Historial Unificado de Suministros</strong>
                <span style="font-size:8px; font-weight:700; color:#666;">Todos · Envíos · CXC · RMA</span>
              </div>
              <div style="display:flex; flex-direction:column; gap:5px; font-size:9px;">
                <div style="border-left:3px solid #0891B2; background:#F0FDFA; padding:5px 7px;">
                  <strong>Tóner Negro MX-60 ×2</strong> <span class="badge" style="background:#ECFEFF; color:#155E75; border:1px solid #A5F3FC; font-size:7.5px;">ENVÍO</span> · <span style="color:#166534; font-weight:700;">+14.200 cop. · 32d</span><br/>
                  <span style="color:#666;">15/12/26 · Alb. ALB-2026-099 · 🗑 Enviar a Papelera</span>
                </div>
                <div style="border-left:3px solid #012067; background:#F8FAFC; padding:5px 7px;">
                  <strong>Unidad Fusor MX-3050 ×1</strong> <span class="badge b-navy" style="font-size:7.5px;">RMA</span> · <span style="color:#666;">VS-2026-0098 · 02/11/26</span>
                </div>
              </div>
              <div style="text-align:center; margin-top:5px; font-size:8.5px; color:#012067; font-weight:700;">▾ Ver más registros</div>
              <div class="pin p-navy" style="top:-10px; right:-8px;">4</div>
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
