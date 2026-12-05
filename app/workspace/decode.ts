import { isUtf8 } from 'node:buffer';
import { execFileSync } from 'node:child_process';

/**
 * Decodifica la salida de los procesos. Las herramientas modernas (Node, npm, Vite, Git)
 * escriben UTF-8; los comandos internos de cmd.exe escriben en la página de códigos OEM
 * del sistema (850 en Windows en español). Cada fragmento se decodifica como UTF-8 si es
 * válido —guardando un carácter cortado entre fragmentos— y, si no, con la página OEM.
 */

// Mitad superior (0x80–0xFF) de la página de códigos 850.
const CP850 =
  'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´­±‗¾¶§÷¸°¨·¹³²■ ';
if (CP850.length !== 128) throw new Error('Tabla CP850 incompleta');

let oemDecoder: ((buf: Buffer) => string) | null = null;

function oem(): (buf: Buffer) => string {
  if (oemDecoder) return oemDecoder;
  let codepage = 850;
  try {
    const out = execFileSync('reg', ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Nls\\CodePage', '/v', 'OEMCP'], { encoding: 'utf8', windowsHide: true, timeout: 3000 });
    codepage = Number(/OEMCP\s+REG_SZ\s+(\d+)/.exec(out)?.[1] ?? 850);
  } catch {
    /* se asume 850 */
  }
  if (codepage === 850) {
    oemDecoder = (buf) => {
      let s = '';
      for (const b of buf) s += b < 0x80 ? String.fromCharCode(b) : CP850[b - 0x80];
      return s;
    };
  } else {
    // Otras configuraciones regionales: aproximación con Windows-1252.
    const td = new TextDecoder('windows-1252');
    oemDecoder = (buf) => td.decode(buf);
  }
  return oemDecoder;
}

export class OutputDecoder {
  #carry: Buffer = Buffer.alloc(0);

  write(chunk: Buffer): string {
    const buf = this.#carry.length ? Buffer.concat([this.#carry, chunk]) : chunk;
    this.#carry = Buffer.alloc(0);
    if (isUtf8(buf)) return buf.toString('utf8');
    // ¿Solo falla porque el último carácter UTF-8 quedó cortado? Se guarda para el siguiente fragmento.
    for (let cut = 1; cut <= 3 && cut < buf.length; cut++) {
      const lead = buf[buf.length - cut]!;
      if (lead >= 0xc0 && isUtf8(buf.subarray(0, buf.length - cut))) {
        this.#carry = Buffer.from(buf.subarray(buf.length - cut));
        return buf.subarray(0, buf.length - cut).toString('utf8');
      }
    }
    return oem()(buf);
  }

  end(): string {
    const rest = this.#carry;
    this.#carry = Buffer.alloc(0);
    return rest.length ? oem()(rest) : '';
  }
}
