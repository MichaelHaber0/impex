// A scanned PDF for the tests: each page is one JPEG and there is no text in it.
export function imagePdf(jpgs: Buffer[], width: number, height: number): Buffer {
  const objs: Buffer[] = [Buffer.alloc(0)];
  objs[1] = Buffer.from("<< /Type /Catalog /Pages 2 0 R >>");
  objs[2] = Buffer.from(`<< /Type /Pages /Kids [${jpgs.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}] /Count ${jpgs.length} >>`);
  jpgs.forEach((j, i) => {
    const p = 3 + i * 3, draw = "q 595 0 0 842 0 0 cm /I Do Q";
    objs[p] = Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /I ${p + 1} 0 R >> >> /Contents ${p + 2} 0 R >>`);
    objs[p + 1] = Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${j.length} >>\nstream\n`), j, Buffer.from("\nendstream")]);
    objs[p + 2] = Buffer.from(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
  });
  let out = Buffer.from("%PDF-1.4\n");
  const at: number[] = [];
  for (let i = 1; i < objs.length; i++) { at.push(out.length); out = Buffer.concat([out, Buffer.from(`${i} 0 obj\n`), objs[i]!, Buffer.from("\nendobj\n")]); }
  return Buffer.concat([out, Buffer.from(`xref\n0 ${objs.length}\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer << /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${out.length}\n%%EOF`)]);
}
/** A grey JPEG of 16 x 16. */
export const GREY = Buffer.from("/9j/4AAQSkZJRgABAQAAAAAAAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAAQABADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAH/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AIAD/9k=", "base64");
/** A JPEG of 16 x 16 with something on it: of a page that is one colour all over, pdfPages says that nothing is on it. */
export const PRINT = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAQABADASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAAAAUG/8QAIBAAAQMEAwEBAAAAAAAAAAAAAQIDBAUGESEAMUEyEv/EABQBAQAAAAAAAAAAAAAAAAAAAAD/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwDU3JNu6PUG0W7S4kuKWgVreUAQvJyPtOsY894tubd0ioOIuKlxIkUNEoWyoEleRgfatYz55xclt1OsVBuRBuOXTG0tBBZZCsKIJP60sb2B15y9AYci0+NHefVIcZaShbyu3CAAVHZ2e++B/9k=", "base64");
