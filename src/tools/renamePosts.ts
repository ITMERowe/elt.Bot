import { contentDir } from '../hub/library/libraryLocation';
import * as fs from 'fs';
import * as path from 'path';
import { writeFileAtomic } from '../hub/core/atomic';
import { applyDateRenames, headingOf, planHumanRenames, postedOn } from '../hub/library/library';

// npm run rename-posts             shows what would be renamed and changes nothing
// npm run rename-posts -- --apply  gives every folder in Content/posts and Content/products a readable name, "<date> <Title>" (see folderNames.ts)
// Every run is added to data/folder-renames.json (planned first, then what was done), so it can be undone by renaming each "to" back to its "from".
// Stop the dashboard first: Windows will not rename a folder whose files are open.
const library = contentDir();
const logFile = path.join(__dirname, '..', '..', 'data', 'folder-renames.json');
const groups = [
  { folder: path.join(library, 'posts'), label: 'posts', describe: (meta: any) => ({ date: postedOn(meta), title: headingOf(meta) }) },
  { folder: path.join(library, 'products'), label: 'products', describe: (meta: any) => ({ date: meta.platforms?.gank?.createdAt || meta.createdAt || '', title: meta.platforms?.gank?.title || meta.title || '' }) }
];

type Run = { at: string; planned: { from: string; to: string }[]; done: { from: string; to: string }[] };
const readRuns = (): Run[] => { try { return JSON.parse(fs.readFileSync(logFile, 'utf8')).runs ?? []; } catch { return []; } };
const apply = process.argv.includes('--apply');
const at = new Date().toISOString();

for (const { folder, label, describe } of groups) {
  const plan = planHumanRenames(folder, describe);
  console.log(`${plan.length} folder${plan.length === 1 ? '' : 's'} in Content/${label} would be renamed.`);
  for (const rename of plan.slice(0, 5)) console.log(`  ${rename.from}  ->  ${rename.to}`);
  if (plan.length > 5) console.log(`  ... and ${plan.length - 5} more`);
  if (!apply || !plan.length) continue;
  const earlier = readRuns();
  writeFileAtomic(logFile, JSON.stringify({ runs: [...earlier, { at, planned: plan, done: [] }] }, null, 2));
  const { done, failed } = applyDateRenames(folder, plan);
  // a folder in Content/duplicates named for a renamed post follows it
  if (label === 'posts') for (const rename of done) {
    const aside = path.join(library, 'duplicates', rename.from);
    if (fs.existsSync(aside) && !fs.existsSync(path.join(library, 'duplicates', rename.to))) fs.renameSync(aside, path.join(library, 'duplicates', rename.to));
  }
  writeFileAtomic(logFile, JSON.stringify({ runs: [...earlier, { at, planned: plan, done }] }, null, 2));
  console.log(`Renamed ${done.length}, failed ${failed.length}. Log: data/folder-renames.json`);
  for (const item of failed) console.log(`  failed: ${item.from}: ${item.error}`);
}
if (!apply) console.log('Nothing was changed. Run with --apply to rename them.');
