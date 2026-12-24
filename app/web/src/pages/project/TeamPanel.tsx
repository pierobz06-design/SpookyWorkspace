import { StatusDot } from '../../components/ui';
import type { TeamSummary } from '../../lib/api';

const NAMES = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', local: 'IA local' } as const;
const SIZES = { small: 'Tarea pequeña', medium: 'Tarea mediana', large: 'Tarea grande' } as const;
const STATUS: Record<TeamSummary['status'], string> = {
  planning: 'preparando el trabajo',
  awaiting: 'esperando tu aprobación',
  working: 'aplicando cambios',
  reviewing: 'en revisión',
  fixing: 'corrigiendo',
  done: 'terminado',
  stopped: 'detenido',
};
const ROLES: Record<string, string> = { plan: 'Planificó', answer: 'Preparó', apply: 'Aplicó', review: 'Revisó', fix: 'Corrigió' };

/** Quién hizo cada etapa del trabajo en equipo y cuánto gastó. */
export function TeamPanel({ team }: { team: TeamSummary }) {
  const tokens = team.members.reduce((n, m) => n + (m.inputTokens ?? 0) + (m.outputTokens ?? 0), 0);
  const tests = team.testStatus === 'passed' ? 'pruebas correctas' : team.testStatus === 'failed' ? 'pruebas con fallos' : null;
  const dot = team.status === 'done' ? 'succeeded' : team.status === 'stopped' ? 'stopped' : 'running';
  return (
    <details className="team-panel">
      <summary>
        <StatusDot state={dot} />
        <strong>Equipo</strong>
        <span>
          {SIZES[team.size]}
          {team.sensitive ? ' y delicada' : ''}: {STATUS[team.status]}
          {team.status === 'working' && team.steps > 1 ? ` (paso ${team.step + 1} de ${team.steps})` : ''}
          {tests ? `, ${tests}` : ''}
        </span>
        <span className="team-total">{tokens.toLocaleString('es-PE')} tokens</span>
      </summary>
      <ul>
        {team.members.map((m, i) => (
          <li key={i}>
            <span>
              {m.status === 'running' ? 'Trabajando' : (ROLES[m.role] ?? 'Respondió')}: <strong>{NAMES[m.agent]}</strong>
              {m.status === 'failed' ? ' (no pudo)' : m.status === 'cancelled' ? ' (detenida)' : ''}
            </span>
            <span className="team-total">
              {m.inputTokens !== null ? `${m.inputTokens.toLocaleString('es-PE')} de entrada, ${(m.outputTokens ?? 0).toLocaleString('es-PE')} de salida` : 'sin datos de consumo'}
              {m.durationMs !== null ? `, ${Math.round(m.durationMs / 1000)} s` : ''}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
