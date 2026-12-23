const MAX_IMAGE = 1600;

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

export function pickImage() {
  const input = Object.assign(document.createElement("input"), {
    type: "file",
    accept: IMAGE_TYPES.join(", "),
  });
  return new Promise<File | null>((resolve) => {
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

export function imageFiles(data: DataTransfer | null) {
  return Array.from(data?.files ?? []).filter((file) => IMAGE_TYPES.includes(file.type));
}

export async function shrinkImage(file: File) {
  const bitmap = await createImageBitmap(file);
  const fit = Math.min(1, MAX_IMAGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * fit);
  canvas.height = Math.round(bitmap.height * fit);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const type = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
  return { src: canvas.toDataURL(type, 0.9), width: canvas.width, height: canvas.height };
}
