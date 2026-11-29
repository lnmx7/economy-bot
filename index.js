require('./env'); // يقرأ .env
const { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, EmbedBuilder, Options, MessageFlags } = require('discord.js');

/* تقليل استهلاك الذاكرة: ما نخزّن إلا اللي يحتاجه البوت فعلاً */
const LEAN = {
  makeCache: Options.cacheWithLimits({ MessageManager: 0, GuildEmojiManager: 0, GuildStickerManager: 0, StageInstanceManager: 0, GuildScheduledEventManager: 0, GuildInviteManager: 0, GuildBanManager: 0, PresenceManager: 0, ReactionManager: 0, ReactionUserManager: 0, GuildMemberManager: { maxSize: 100, keepOverLimit: m => m.id === m.client.user?.id } }),
  sweepers: { users: { interval: 3600, filter: () => u => u.id !== u.client.user?.id } },
};

const fs = require('fs');

/* حفظ مؤجّل وآمن: يجمّع الكتابات (مرة كل 3 ثواني كحد أقصى) بدل إعادة كتابة الملف كاملاً مع كل حدث، ويحفظ فوراً عند الإغلاق */
const saveLater = (() => {
  const timers = new Map(), pend = new Map();
  const flush = f => { const g = pend.get(f); if (!g) return; pend.delete(f); try { fs.writeFileSync(f + '.tmp', JSON.stringify(g())); fs.renameSync(f + '.tmp', f); } catch (e) { console.error('save failed:', e.message); } };
  process.on('exit', () => { for (const f of [...pend.keys()]) flush(f); });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));
  return (f, get, ms = 3000) => { pend.set(f, get); if (!timers.has(f)) timers.set(f, setTimeout(() => { timers.delete(f); flush(f); }, ms).unref()); };
})();

const load = f => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {});
const save = (f, d) => saveLater(f, () => d);
const client = new Client({ ...LEAN, intents: [GatewayIntentBits.Guilds] });
const DB = 'economy.json', db = load(DB);
const bal = id => (db[id] ||= { coins: 0, daily: 0, work: 0 });
const cmds = [
  new SlashCommandBuilder().setName('balance').setDescription('رصيدك أو رصيد عضو').addUserOption(o => o.setName('user').setDescription('العضو')),
  new SlashCommandBuilder().setName('daily').setDescription('استلم مكافأتك اليومية'),
  new SlashCommandBuilder().setName('give').setDescription('حوّل عملات لعضو').addUserOption(o => o.setName('user').setDescription('العضو').setRequired(true)).addIntegerOption(o => o.setName('amount').setDescription('المبلغ').setMinValue(1).setRequired(true)),
  new SlashCommandBuilder().setName('work').setDescription('اشتغل واكسب عملات (كل ساعة)'),
  new SlashCommandBuilder().setName('gamble').setDescription('راهن بعملاتك: فرصة 45% تضاعف المبلغ').addIntegerOption(o => o.setName('amount').setDescription('المبلغ').setMinValue(1).setRequired(true)),
  new SlashCommandBuilder().setName('top').setDescription('أغنى 10 أعضاء'),
];
const JOBS = ['برمجت موقع', 'صممت شعار', 'وصلت طلب', 'أصلحت جهاز', 'كتبت مقال'];
client.on('interactionCreate', async i => {
  if (!i.isChatInputCommand()) return;
  const me = bal(i.user.id), n = i.commandName;
  if (n === 'balance') { const t = i.options.getUser('user') || i.user; return i.reply({ content: `💰 رصيد ${t}: **${db[t.id]?.coins ?? 0}**`, allowedMentions: { parse: [] } }); }
  if (n === 'daily') {
    const left = me.daily + 864e5 - Date.now();
    if (left > 0) return i.reply({ content: `⏳ ارجع بعد ${Math.ceil(left / 36e5)} ساعة`, flags: MessageFlags.Ephemeral });
    const g = 200 + Math.floor(Math.random() * 301); me.coins += g; me.daily = Date.now(); save(DB, db);
    return i.reply(`🎁 استلمت **${g}** عملة`);
  }
  if (n === 'work') {
    const left = (me.work || 0) + 36e5 - Date.now();
    if (left > 0) return i.reply({ content: `⏳ تعبت! ارجع بعد ${Math.ceil(left / 6e4)} دقيقة`, flags: MessageFlags.Ephemeral });
    const g = 50 + Math.floor(Math.random() * 101); me.coins += g; me.work = Date.now(); save(DB, db);
    return i.reply(`💼 ${JOBS[Math.floor(Math.random() * JOBS.length)]} وكسبت **${g}** عملة`);
  }
  if (n === 'gamble') {
    const a = i.options.getInteger('amount');
    if (me.coins < a) return i.reply({ content: 'رصيدك ما يكفي', flags: MessageFlags.Ephemeral });
    const win = Math.random() < 0.45; me.coins += win ? a : -a; save(DB, db);
    return i.reply(win ? `🎰 فزت! ربحت **${a}** ورصيدك **${me.coins}**` : `💸 خسرت **${a}** ورصيدك **${me.coins}**`);
  }
  if (n === 'give') {
    const t = i.options.getUser('user'), a = i.options.getInteger('amount');
    if (t.bot || t.id === i.user.id) return i.reply({ content: 'ما تقدر تحوّل لهذا العضو', flags: MessageFlags.Ephemeral });
    if (me.coins < a) return i.reply({ content: 'رصيدك ما يكفي', flags: MessageFlags.Ephemeral });
    me.coins -= a; bal(t.id).coins += a; save(DB, db);
    return i.reply({ content: `✅ حوّلت **${a}** إلى ${t}`, allowedMentions: { parse: [] } });
  }
  const rows = Object.entries(db).sort((a, b) => b[1].coins - a[1].coins).slice(0, 10);
  i.reply({ content: rows.map(([id, u], k) => `${k + 1}. <@${id}> — ${u.coins}`).join('\n') || 'لا أحد بعد', allowedMentions: { parse: [] } });
});

client.once('ready', async () => {
  await new REST().setToken(process.env.DISCORD_TOKEN).put(Routes.applicationCommands(client.user.id), { body: cmds.map(c => c.toJSON()) });
  console.log('Ready:', client.user.tag);
});
client.login(process.env.DISCORD_TOKEN);
