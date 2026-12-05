/**
 * Muestra el uso de los límites de Claude (ventanas de 5 h y 7 días) con una consulta mínima
 * al modelo más ligero. Sirve para pausar el desarrollo antes de agotar el límite.
 * Uso: node tools/claude-usage.ts
 */
import { spawn } from 'node:child_process';
import os from 'node:os';
import { findBinary } from '../app/core/ai/agents.ts';

const bin = findBinary('claude');
if (!bin) throw new Error('Claude Code no está instalado.');
const c = spawn(bin, ['-p', '--model', 'haiku', '--output-format', 'stream-json', '--verbose', '--restricted', '--strict-mcp-config', '--no-session-persistence'], {
  cwd: os.tmpdir(),
  windowsHide: true,
});
let out = '';
c.stdout.on('data', (d) => (out += d));
c.stdin.end('Responde solo: ok');
c.on('close', () => {
  const line = out.split('\n').find((l) => l.includes('rate_limit_event'));
  if (!line) return console.log('Sin datos de límite.');
  const w = JSON.parse(line).rate_limit_info.unifiedWindows as Record<string, { utilization: number; resetsAt: number }>;
  for (const [k, v] of Object.entries(w)) {
    console.log(`${k === 'five_hour' ? 'Ventana de 5 h' : k === 'seven_day' ? 'Semanal' : k}: ${Math.round(v.utilization * 100)} % usado · se renueva ${new Date(v.resetsAt * 1000).toLocaleString('es-PE', { timeZone: 'America/Lima' })}`);
  }
});
