import { contentDir } from '../hub/library/libraryLocation';
import * as path from 'path';
import { stampPostDates } from '../hub/library/library';

// npm run stamp-posts  sets the modified time of each folder in Content/posts to the post's date (see stampPostDates),
// so sorting by "Date modified" in Explorer shows the posts in order. A backup does the same when it finishes.
const changed = stampPostDates(path.join(contentDir(), 'posts'));
console.log(changed ? `Set the modified time of ${changed} folder${changed === 1 ? '' : 's'}.` : 'Every folder already has its post date.');
