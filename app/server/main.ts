import { loadConfig } from '../core/config.ts';
import { AlreadyRunningError, startServer } from './start.ts';

/** Punto de entrada: `npm start` (producción) o `npm run dev` (desarrollo). */
async function main(): Promise<void> {
  const config = loadConfig();
  let server;
  try {
    server = await startServer(config, {
      onStopped: (reason) => {
        console.log(`SpookyWorkspace cerrado (${reason}).`);
        process.exit(0);
      },
    });
  } catch (error) {
    if (error instanceof AlreadyRunningError) {
      console.log(`${error.message}\nNo se inicia una segunda instancia.`);
      return;
    }
    if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') {
      console.error(`El puerto ${config.port} está ocupado por otro programa. Usa --port=NUMERO para elegir otro.`);
      process.exitCode = 1;
      return;
    }
    throw error;
  }

  console.log(`SpookyWorkspace ${config.version} (${config.env}) listo en ${server.startupMs} ms.`);
  // El enlace lleva la clave de sesión: solo se muestra en una terminal, nunca en el registro.
  if (process.stdout.isTTY) console.log(`Abrir sesión: ${server.sessionUrl}`);
  else console.log('Iniciado en segundo plano. Ábrelo con el acceso directo de SpookyWorkspace.');
  if (server.recovered.requeued.length || server.recovered.needsReview.length) {
    console.log(
      `Tareas recuperadas tras una interrupción: ${server.recovered.requeued.length} reanudadas, ` +
        `${server.recovered.needsReview.length} pendientes de tu revisión.`,
    );
  }

  const shutdown = (signal: string) => {
    server.stop(signal).catch((error: unknown) => {
      console.error(error);
      process.exit(1);
    });
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP'] as const) process.once(signal, () => shutdown(signal));
}

main().catch((error: unknown) => {
  console.error('No se pudo iniciar SpookyWorkspace:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
