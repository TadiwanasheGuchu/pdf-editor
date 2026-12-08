import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export async function samplePdf() {
  const pdf = await PDFDocument.create();
  const serif = await pdf.embedFont(StandardFonts.TimesRoman);
  const italic = await pdf.embedFont(StandardFonts.TimesRomanItalic);
  const sans = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.10, 0.19, 0.17);
  const accent = rgb(0.24, 0.39, 0.31);
  const line = rgb(0.82, 0.86, 0.79);
  const topics = [
    ['The spaces', 'in between', 'A field guide to noticing the everyday.', ['Look closely.', 'Leave room for surprises.']],
    ['On the', 'quiet trail', 'What changes when we slow down?', ['Follow the light.', 'Take the long way home.']],
    ['Notes for', 'next time', 'Small observations worth keeping.', ['Bring a pencil.', 'Begin wherever you are.']],
  ];

  topics.forEach(([first, second, subtitle, notes], index) => {
    const page = pdf.addPage([540, 650]);
    const write = (text, x, y, size, font = sans, color = ink) =>
      page.drawText(text, { x, y, size, font, color });

    page.drawRectangle({ x: 0, y: 0, width: 540, height: 650, color: rgb(0.982, 0.978, 0.951) });
    write('F I E L D N O T E S', 43, 597, 12, bold, accent);
    write('VOLUME 01 / WINTER', 382, 597, 9, sans, accent);
    page.drawLine({ start: { x: 43, y: 578 }, end: { x: 497, y: 578 }, color: line, thickness: 1 });
    write(first, 42, 491, 65, serif);
    write(second, 42, 422, 65, italic, accent);
    write(subtitle, 46, 380, 15);
    page.drawRectangle({ x: 43, y: 119, width: 454, height: 222, color: rgb(0.90, 0.92, 0.85) });
    for (let row = 0; row < 11; row += 1) {
      let path = '';
      for (let x = 0; x <= 454; x += 2) {
        const distance = Math.hypot((x - 250) / 145, (row - 5) / 6);
        const y = 20 + row * 16 + 18 * Math.sin(x / 66 + row / 4) * Math.exp(-distance / 2);
        path += `${x === 0 ? 'M' : ' L'}${x} ${y.toFixed(2)}`;
      }
      page.drawSvgPath(path, { x: 43, y: 319, borderColor: accent, borderWidth: 0.7, borderOpacity: 0.6 });
    }
    write(notes[0], 44, 83, 12, bold);
    write(notes[1], 44, 62, 11);
    write(`0${index + 1} / 03`, 455, 62, 10, sans, accent);
  });
  return pdf.save();
}
