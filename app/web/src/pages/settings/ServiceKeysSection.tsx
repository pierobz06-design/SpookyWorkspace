import { useEffect, useState } from 'react';
import { SectionHeader } from '../../components/ui';
import { api, type ServiceKeys } from '../../lib/api';

const KEYS: { name: keyof ServiceKeys; label: string; text: string }[] = [
  { name: 'googlePlaces', label: 'Google Places', text: 'Para ver negocios y calificaciones de Google Maps en Buscar clientes. Se crea en Google Cloud con Places API (New) activada y pide una cuenta de facturación. La app hace 300 consultas al mes como máximo.' },
  { name: 'pexels', label: 'Pexels', text: 'Fotos con licencia libre para las webs demo. Es gratis. Sin clave, las webs usan ilustraciones propias.' },
];

/** Claves opcionales de otros servicios. Una vez guardadas no se vuelven a mostrar. */
export function ServiceKeysSection() {
  const [status, setStatus] = useState<ServiceKeys | null>(null);
  const [values, setValues] = useState<Record<keyof ServiceKeys, string>>({ googlePlaces: '', pexels: '' });
  const [message, setMessage] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);
  useEffect(() => {
    api.serviceKeys().then(setStatus, (e: Error) => setMessage({ tone: 'danger', text: e.message }));
  }, []);

  const save = async (name: keyof ServiceKeys, value: string | null) => {
    try {
      setStatus(await api.setServiceKey(name, value));
      setValues({ ...values, [name]: '' });
      setMessage({ tone: 'ok', text: value ? 'Clave guardada en este equipo.' : 'Clave quitada.' });
    } catch (e) {
      setMessage({ tone: 'danger', text: (e as Error).message === 'Datos no válidos.' ? 'Esa clave no tiene un formato válido: cópiala completa y sin espacios.' : (e as Error).message });
    }
  };

  return (
    <section className="section" aria-labelledby="keys-title">
      <SectionHeader title="Claves de servicios" id="keys-title" note="Se guardan solo en este equipo, en la carpeta data" />
      {message && (
        <div className="notice" data-tone={message.tone} role={message.tone === 'danger' ? 'alert' : 'status'}>
          {message.text}
        </div>
      )}
      <div className="group">
        {KEYS.map((k) => (
          <div className="row" key={k.name}>
            <div className="row-main">
              <label className="row-title" htmlFor={`key-${k.name}`}>
                {k.label} {status?.[k.name] && <span className="tag">Guardada</span>}
              </label>
              <div className="row-subtitle">{k.text}</div>
            </div>
            <div className="field-row" style={{ flex: '1 1 300px' }}>
              <input id={`key-${k.name}`} className="input" type="password" autoComplete="off" spellCheck={false} placeholder={status?.[k.name] ? 'Escribe otra para cambiarla' : 'Pega aquí tu clave'} value={values[k.name]} onChange={(e) => setValues({ ...values, [k.name]: e.target.value })} />
              <button type="button" className="btn" aria-label={`Guardar clave de ${k.label}`} disabled={values[k.name].trim().length < 20} onClick={() => void save(k.name, values[k.name].trim())}>
                Guardar
              </button>
              {status?.[k.name] && (
                <button type="button" className="btn" aria-label={`Quitar clave de ${k.label}`} onClick={() => void save(k.name, null)}>
                  Quitar
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
