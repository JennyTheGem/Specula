import { ICON_SIZE, serverIcon } from "../../shared/serverIcon.ts";

/** Bigger than this a phone may not give a canvas. */
const LARGEST = 2048;

function square(from: CanvasImageSource, x: number, y: number, side: number, size: number) {
  const canvas = Object.assign(document.createElement("canvas"), { width: size, height: size });
  const pen = canvas.getContext("2d")!;
  // Small pixel art stays sharp when it fits a whole number of times.
  pen.imageSmoothingEnabled = side > size || size % side !== 0;
  pen.drawImage(from, x, y, side, side, 0, 0, size, size);
  return { canvas, pen };
}

/** The middle of any picture as a server's icon. It is drawn again, so nothing else of the file comes along. Fails when the browser cannot show it. */
export async function drawIcon(file: Blob) {
  // Without its type an svg is no picture.
  const picture = await createImageBitmap(new Blob([file]), { imageOrientation: "from-image" });
  const side = Math.min(picture.width, picture.height);
  let size = ICON_SIZE;
  while (size * 2 <= Math.min(side, LARGEST)) size *= 2;
  let icon = square(picture, (picture.width - side) / 2, (picture.height - side) / 2, side, size);
  picture.close();
  // By halves, since one big step skips most of the picture in some browsers.
  for (; size > ICON_SIZE; size /= 2) icon = square(icon.canvas, 0, 0, size, size / 2);
  // Some browsers draw nothing of a file that is cut off.
  const empty = icon.pen.getImageData(0, 0, ICON_SIZE, ICON_SIZE).data.every((value, at) => at % 4 !== 3 || value === 0);
  const png = empty ? null : serverIcon(icon.canvas.toDataURL("image/png"));
  if (!png) throw new Error("The browser drew no usable picture");
  return png;
}
