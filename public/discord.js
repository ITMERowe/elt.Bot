// Discord page: the bot token and channel, and a test message. The status poll keeps `discord` up to date (forms.js).
let discord = { ready: false, channel: '' };
// Once connected the page leads with the features, since that is what a return visit is for; the connection shrinks to one row
// with a Change button, and comes back to the top with the fields open when the bot is not connected.
let connectionOpen = false;
function renderDiscord() {
	const editing = !discord.ready || connectionOpen;
	$('#view-discord').classList.toggle('connected', discord.ready);
	$('#discordFields').hidden = !editing;
	$('#discordSave').hidden = !editing;
	$('#discordChange').hidden = !discord.ready;
	$('#discordChange').textContent = connectionOpen ? 'Cancel' : 'Change';
	const trouble = discord.ready ? (discord.welcome || {}).error : '';
	$('#discordAlert').hidden = !trouble;
	$('#discordAlert').textContent = trouble || '';
	$('#discordChip').textContent = discord.ready ? `Connected to #${discord.channel}` : 'Needs token';
	$('#discordChip').className = `chip ${discord.ready ? 'good' : 'warn'}`;
	$('#discordSave').classList.toggle('primary', !discord.ready);
	$('#discordTest').hidden = !discord.ready;
	// the other sections stay on the page, switched off until the bot is connected
	for (const id of ['announceSend', 'announceSkip', 'welcomeToggle', 'welcomePreview', 'modToggle', 'modWarning']) $(`#${id}`).disabled = !discord.ready;
	renderWelcome();
	renderModeration();
	if (discord.ready) loadAnnounce(); else $('#announceText').textContent = NEEDS_BOT;
}
// New Gank posts the channel has not been told about (see src/hub/discord/announce.ts). Nothing is announced until "Start from now".
const NEEDS_BOT = 'Connect the bot above first.';
let announcePending = [];
async function loadAnnounce() {
	try {
		const { started, items } = await api('/api/discord/pending');
		announcePending = items;
		$('#announceText').textContent = !started ? 'The channel has not been told about any post yet. Start from now to announce only the ones you add after this.'
			: items.length ? `${items.length} new Gank post${items.length === 1 ? '' : 's'} not announced yet: ${items.slice(0, 3).map(item => item.title).join(', ')}${items.length > 3 ? ', ...' : ''}` : 'Nothing new to announce.';
		$('#announceSend').hidden = !started || !items.length;
		$('#announceSend').textContent = `Announce ${items.length}`;
		$('#announceSkip').hidden = started && !items.length;
		$('#announceSkip').textContent = started ? 'Skip them' : 'Start from now';
	} catch (error) { $('#announceText').textContent = error.message; }
}
$('#announceSkip').addEventListener('click', async () => {
	try { await api('/api/discord/announce', { method: 'POST', body: JSON.stringify({ action: 'skip' }) }); toast('Up to date'); await loadAnnounce(); }
	catch (error) { toast(error.message, { error: true }); }
});
$('#announceSend').addEventListener('click', async () => {
	if (!await ask({ title: `Announce ${announcePending.length} post${announcePending.length === 1 ? '' : 's'} in #${discord.channel}?`, message: 'Members and pay per view posts go out as a title and a link, without their pictures. At most 10 are sent at a time.', rows: [['Posts', announcePending.slice(0, 10).map(item => item.title)]], confirmLabel: 'Announce' })) return;
	$('#announceSend').disabled = true;
	try { const { sent, left } = await api('/api/discord/announce', { method: 'POST', body: JSON.stringify({ action: 'send' }) }); toast(`Announced ${sent}${left ? `, ${left} left` : ''}`); }
	catch (error) { toast(error.message, { error: true }); }
	finally { $('#announceSend').disabled = false; await loadAnnounce(); }
});
$('#discordSave').addEventListener('click', async () => {
	say($('#discordMessage'), 'Checking with Discord…');
	$('#discordSave').disabled = true;
	try {
		const { channel } = await api('/api/session/discord', { method: 'PUT', body: JSON.stringify({ token: $('#discordToken').value, channelId: $('#discordChannel').value }) });
		$('#discordToken').value = '';
		connectionOpen = false;
		discord = { ready: true, channel };
		renderDiscord();
		say($('#discordMessage'), `Connected. The bot can post in #${channel}.`);
		toast('Discord connected');
	} catch (error) { say($('#discordMessage'), error.message, true); }
	finally { $('#discordSave').disabled = false; }
});
$('#discordTest').addEventListener('click', async () => {
	$('#discordTest').disabled = true;
	try { await api('/api/discord/test', { method: 'POST' }); say($('#discordMessage'), `Sent a test message to #${discord.channel}.`); }
	catch (error) { say($('#discordMessage'), error.message, true); }
	finally { $('#discordTest').disabled = false; }
});
$('#discordChange').addEventListener('click', () => { connectionOpen = !connectionOpen; renderDiscord(); if (connectionOpen) $('#discordToken').focus(); });
renderDiscord();
window.addEventListener('hashchange', () => { if (location.hash === '#discord' && discord.ready) loadAnnounce(); });
// Welcome new members: the bot logs in and posts a picture when someone joins. The status poll supplies discord.welcome.
function renderWelcome() {
	const welcome = discord.welcome || {};
	$('#welcomeChip').textContent = !welcome.on ? 'Off' : welcome.error ? 'Problem' : welcome.ready ? 'On' : welcome.running ? 'Connecting' : 'Not running';
	$('#welcomeChip').className = `chip ${welcome.on && welcome.ready ? 'good' : welcome.error ? 'warn' : 'plain'}`;
	$('#welcomeToggle').textContent = welcome.on ? 'Turn off' : 'Turn on';
	$('#welcomeToggle').classList.toggle('primary', !welcome.on);
	$('#welcomeText').textContent = !discord.ready ? NEEDS_BOT : welcome.error || `Posts a picture in #${discord.channel} whenever someone joins the server. Needs Server Members Intent switched on in the Discord Developer Portal.`;
}
$('#welcomeToggle').addEventListener('click', async () => {
	$('#welcomeToggle').disabled = true;
	try { discord.welcome = await api('/api/discord/welcome', { method: 'POST', body: JSON.stringify({ on: !(discord.welcome || {}).on }) }); renderWelcome(); }
	catch (error) { $('#welcomeText').textContent = error.message; }
	finally { $('#welcomeToggle').disabled = false; }
});
$('#welcomePreview').addEventListener('click', async () => {
	$('#welcomePreview').disabled = true;
	try { const { image } = await api('/api/discord/welcome/preview', { method: 'POST' }); let picture = $('#welcomeImage'); if (!picture) { picture = Object.assign(document.createElement('img'), { id: 'welcomeImage', className: 'welcome-image', alt: 'Sample welcome picture' }); $('#welcomeText').after(picture); } picture.src = image; }
	catch (error) { $('#welcomeText').textContent = error.message; }
	finally { $('#welcomePreview').disabled = false; }
});
// Forbidden channel: whoever posts there is punished (hub/moderation.ts). Off until switched on, and switching on asks first.
function renderModeration() {
	const mod = (discord.welcome || {}).moderation || { on: false, channelIds: [], lastAction: '' };
	$('#modChip').textContent = mod.on ? 'On' : 'Off';
	$('#modChip').className = `chip ${mod.on ? 'good' : 'plain'}`;
	$('#modToggle').textContent = mod.on ? 'Turn off' : 'Turn on';
	$('#modToggle').classList.toggle('primary', !mod.on);
	if (document.activeElement !== $('#modChannels')) $('#modChannels').value = mod.channelIds.join(', ');
	$('#modText').textContent = !discord.ready ? NEEDS_BOT : (discord.welcome || {}).error || mod.lastAction || 'Plain chat there deletes the last hour of that member\'s messages and times them out for an hour. A message that mentions @everyone, @here or someone bans them. Staff and the owner are never touched.';
}
$('#modToggle').addEventListener('click', async () => {
	const mod = (discord.welcome || {}).moderation || { on: false };
	if (!mod.on && !await ask({ title: 'Turn on the forbidden channel?', message: 'The bot will punish anyone who posts there, with no further question. It needs Ban Members, Moderate Members and Manage Messages, and a role above the people it acts on.', rows: [['Chat', 'Deletes the last hour of their messages, times them out for an hour'], ['Mention of @everyone, @here or a user', 'Deletes their messages and bans them']], confirmLabel: 'Turn on', danger: true })) return;
	$('#modToggle').disabled = true;
	try { discord.welcome = await api('/api/discord/moderation', { method: 'POST', body: JSON.stringify({ on: !mod.on, channelIds: $('#modChannels').value }) }); renderModeration(); renderWelcome(); }
	catch (error) { $('#modText').textContent = error.message; }
	finally { $('#modToggle').disabled = false; }
});
$('#modWarning').addEventListener('click', async () => {
	if (!await ask({ title: 'Post the warning in the forbidden channel?', message: 'It says the channel is not for chatting and that messages there may result in an automatic ban.', confirmLabel: 'Post' })) return;
	try { await api('/api/discord/warning', { method: 'POST' }); toast('Warning posted'); }
	catch (error) { $('#modText').textContent = error.message; }
});
