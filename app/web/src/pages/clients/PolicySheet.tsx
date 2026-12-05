import { useEffect, useState } from 'react';
import { Sheet } from '../../components/ui';
import { api, type CommercialPolicy } from '../../lib/api';

const EMPTY: Omit<CommercialPolicy, 'configuredAt'> = {
  senderName: '',
  senderBusiness: '',
  privacyNotice: '',
  maxPerWeek: 2,
  quietFrom: 20,
  quietTo: 8,
  retentionMonths: 24,
  aiDisclosure: true,
};

/** Política comercial (§45): sin ella, la comunicación y la IA comercial quedan desactivadas. */
export function PolicySheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [form, setForm] = useState(EMPTY);
  const [configuredAt, setConfiguredAt] = useState<string | null>(null);
  const [expired, setExpired] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setInfo(null);
    setLoaded(false);
    api.policy().then(
      (r) => {
        if (r.policy) {
          const { configuredAt: at, ...rest } = r.policy;
          setForm(rest);
          setConfiguredAt(at ?? null);
        } else {
          setForm(EMPTY);
          setConfiguredAt(null);
        }
        setExpired(r.expiredMessages);
        setLoaded(true);
      },
      (e: Error) => setError(e.message),
    );
  }, [open]);

  const valid = loaded && form.senderName.trim().length >= 2 && form.privacyNotice.trim().length >= 20;
  const save = async () => {
    if (!valid) return;
    setError(null);
    try {
      await api.savePolicy(form);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const num = (k: 'maxPerWeek' | 'quietFrom' | 'quietTo' | 'retentionMonths') => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: Math.round(Number(e.target.value || 0)) });

  return (
    <Sheet
      open={open}
      onClose={onClose}
      onSubmit={() => void save()}
      title="Política comercial"
      footer={
        <>
          {configuredAt && (
            <button
              type="button"
              className="btn btn-danger"
              style={{ marginRight: 'auto' }}
              onClick={() => window.confirm('¿Desactivar la comunicación comercial? Se bloquearán los envíos y los borradores de IA hasta que vuelvas a configurarla.') && void api.clearPolicy().then(onClose, (e: Error) => setError(e.message))}
            >
              Desactivar
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" disabled={!valid} onClick={() => void save()}>
            Guardar política
          </button>
        </>
      }
    >
      {error && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}
      {info && (
        <div className="notice" data-tone="ok" role="status">
          {info}
        </div>
      )}
      <p className="muted small">
        En Perú, las comunicaciones comerciales por teléfono, mensajes o correo requieren consentimiento previo (Ley 29571, art. 58, modificado por la Ley 32323) y los datos personales se tratan según la Ley 29733 y su
        reglamento (D. S. 016-2024-JUS). Esta configuración aplica controles técnicos, pero no reemplaza una revisión legal.
      </p>
      {!configuredAt && <p className="field-help">Mientras no la guardes, no podrás registrar envíos ni pedir borradores comerciales a la IA.</p>}
      <div className="field-row" style={{ marginTop: 12 }}>
        <div className="field" style={{ flex: 1, marginTop: 0 }}>
          <label className="field-label" htmlFor="pol-name">
            Tu nombre (firma)
          </label>
          <input id="pol-name" disabled={!loaded} className="input" maxLength={120} value={form.senderName} onChange={(e) => setForm({ ...form, senderName: e.target.value })} />
        </div>
        <div className="field" style={{ flex: 1, marginTop: 0 }}>
          <label className="field-label" htmlFor="pol-biz">
            Negocio o marca
          </label>
          <input id="pol-biz" className="input" maxLength={160} value={form.senderBusiness} onChange={(e) => setForm({ ...form, senderBusiness: e.target.value })} />
        </div>
      </div>
      <div className="field">
        <label className="field-label" htmlFor="pol-notice">
          Aviso de privacidad (lo que dirás sobre el uso de sus datos)
        </label>
        <textarea
          id="pol-notice"
          className="textarea"
          maxLength={2000}
          value={form.privacyNotice}
          onChange={(e) => setForm({ ...form, privacyNotice: e.target.value })}
          placeholder="Para qué usas sus datos, cuánto tiempo los guardas y cómo pedir la baja o la eliminación."
        />
      </div>
      <div className="field-row" style={{ marginTop: 12 }}>
        <div className="field" style={{ flex: 1, marginTop: 0 }}>
          <label className="field-label" htmlFor="pol-week">
            Máx. mensajes por semana
          </label>
          <input id="pol-week" className="input" type="number" min={1} max={14} value={form.maxPerWeek} onChange={num('maxPerWeek')} />
        </div>
        <div className="field" style={{ flex: 1, marginTop: 0 }}>
          <label className="field-label" htmlFor="pol-from">
            Descanso desde (hora)
          </label>
          <input id="pol-from" className="input" type="number" min={0} max={23} value={form.quietFrom} onChange={num('quietFrom')} />
        </div>
        <div className="field" style={{ flex: 1, marginTop: 0 }}>
          <label className="field-label" htmlFor="pol-to">
            Hasta (hora)
          </label>
          <input id="pol-to" className="input" type="number" min={0} max={23} value={form.quietTo} onChange={num('quietTo')} />
        </div>
        <div className="field" style={{ flex: 1, marginTop: 0 }}>
          <label className="field-label" htmlFor="pol-ret">
            Conservar (meses)
          </label>
          <input id="pol-ret" className="input" type="number" min={1} max={120} value={form.retentionMonths} onChange={num('retentionMonths')} />
        </div>
      </div>
      <p className="field-help">Responder a quien te acaba de escribir no cuenta para el límite semanal. El horario de descanso aplica a llamadas y WhatsApp.</p>
      <label className="check" style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10 }}>
        <input type="checkbox" checked={form.aiDisclosure} onChange={(e) => setForm({ ...form, aiDisclosure: e.target.checked })} />
        Indicar en los borradores de IA que se prepararon con ayuda de IA
      </label>
      {configuredAt && (
        <div className="row" style={{ marginTop: 16, paddingInline: 0 }}>
          <span className="row-main">
            <span className="row-title">Retención</span>
            <span className="row-subtitle" style={{ display: 'block' }}>
              {expired ? `${expired} ${expired === 1 ? 'mensaje supera' : 'mensajes superan'} el plazo de conservación.` : 'Ningún mensaje supera el plazo de conservación.'}
            </span>
          </span>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            disabled={!expired}
            onClick={() =>
              window.confirm(`¿Eliminar definitivamente ${expired} mensajes vencidos?`) &&
              void api.purgeMessages().then(
                (r) => (setInfo(`Se eliminaron ${r.removed} mensajes.`), setExpired(0)),
                (e: Error) => setError(e.message),
              )
            }
          >
            Eliminar vencidos
          </button>
        </div>
      )}
    </Sheet>
  );
}
