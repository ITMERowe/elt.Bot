import * as fs from 'fs';
import * as path from 'path';
import { createCanvas, loadImage, GlobalFonts, SKRSContext2D, Image } from '@napi-rs/canvas';

// The welcome picture from the old bot (legacy/ganknow-discord/src/discord/welcomeBanner.ts), 900x280, taking plain values so it
// needs no Discord login to draw and a test can hold it. Its artwork and fonts stay where the old bot kept them.
const ASSETS = path.join(__dirname, '..', '..', 'legacy', 'ganknow-discord', 'public');
const BACKGROUND = path.join(ASSETS, 'welcome-background.png');
const FOREGROUND = path.join(ASSETS, 'welcome-foreground.png');
const TEXT_FONT = { family: 'DreamLife', file: path.join(ASSETS, 'fonts', 'DreamLife-V1.0.0_by_MaxiGamer.otf') };
const TITLE_FONT = { family: 'MoonGetHeavy', file: path.join(ASSETS, 'fonts', 'moon_get-Heavy.otf') };

export const WIDTH = 900;
export const HEIGHT = 280;
const TEXT_LEFT = 235;
const TEXT_RIGHT_PADDING = 24;

export interface WelcomeInfo { name: string; avatar: string | Buffer; guildName: string; memberCount: number } // avatar: a picture URL or its bytes

let fontsDone = false;
function registerFonts(): void {
  if (fontsDone) return;
  fontsDone = true;
  for (const font of [TEXT_FONT, TITLE_FONT]) {
    try { GlobalFonts.registerFromPath(font.file, font.family); } catch { /* the text falls back to sans-serif */ }
  }
}

const drawCover = (context: SKRSContext2D, image: Image): void => {
  const scale = Math.max(WIDTH / image.width, HEIGHT / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  context.drawImage(image, (WIDTH - width) / 2, (HEIGHT - height) / 2, width, height);
};

// The title shrinks from 38 to 24 px until it fits beside the avatar.
function fitTitle(context: SKRSContext2D, text: string): void {
  const available = WIDTH - TEXT_LEFT - TEXT_RIGHT_PADDING;
  let size = 38;
  for (; size > 24; size--) {
    context.font = `700 ${size}px "${TITLE_FONT.family}"`;
    if (context.measureText(text).width <= available) return;
  }
  context.font = `700 ${size}px "${TITLE_FONT.family}"`;
}

const optional = async (file: string): Promise<Image | null> => { try { return await loadImage(fs.readFileSync(file)); } catch { return null; } }; // artwork is optional

export async function createWelcomeBanner(info: WelcomeInfo): Promise<Buffer> {
  registerFonts();
  const canvas = createCanvas(WIDTH, HEIGHT);
  const context = canvas.getContext('2d');
  context.fillStyle = '#17151c';
  context.fillRect(0, 0, WIDTH, HEIGHT);
  const background = await optional(BACKGROUND);
  if (background) drawCover(context, background);
  context.fillStyle = 'rgba(0, 0, 0, 0.16)';
  context.fillRect(0, 0, WIDTH, HEIGHT);

  const avatar = await loadImage(info.avatar);
  context.save();
  context.beginPath();
  context.arc(115, HEIGHT / 2, 78, 0, Math.PI * 2);
  context.clip();
  context.drawImage(avatar, 37, HEIGHT / 2 - 78, 156, 156);
  context.restore();
  const foreground = await optional(FOREGROUND);
  if (foreground) drawCover(context, foreground);

  context.fillStyle = '#ffffff';
  const title = `Welcome, ${info.name}!`;
  fitTitle(context, title);
  context.lineWidth = 7;
  context.strokeStyle = '#fc9fb8';
  context.strokeText(title, TEXT_LEFT, 105);
  context.fillText(title, TEXT_LEFT, 105);
  context.font = `500 32px "${TEXT_FONT.family}"`;
  context.shadowColor = 'rgba(0, 0, 0, 0.55)';
  context.shadowBlur = 3;
  context.shadowOffsetX = 2;
  context.shadowOffsetY = 2;
  context.strokeStyle = '#000000';
  context.lineWidth = 2;
  context.strokeText(`to ${info.guildName}`, TEXT_LEFT, 155);
  context.fillText(`to ${info.guildName}`, TEXT_LEFT, 155);
  context.font = `500 24px "${TEXT_FONT.family}"`;
  const count = `You are member ${info.memberCount.toLocaleString('en-US')}!`;
  context.strokeText(count, TEXT_LEFT, 190);
  context.fillText(count, TEXT_LEFT, 190);
  return canvas.toBuffer('image/png');
}
