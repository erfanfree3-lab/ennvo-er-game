// Pure lobby state & economy logic for ENNVO ER (decoupled for fast node:test verification)

export const TEAM_MODES = {
  solo: { id: 'solo', label: 'SOLO', max: 1 },
  duo: { id: 'duo', label: 'DUO', max: 2 },
  squad: { id: 'squad', label: 'SQUAD', max: 4 },
};

export const STORE_ITEMS = [
  {
    id: 'inferno',
    kind: 'skin',
    category: 'outfits',
    name: 'Red Criminal',
    desc: 'Mythic Crimson Suit',
    currency: 'diamonds',
    price: 180,
    previewType: 'skin',
    palette: { body: 0x8b0f1b, accent: 0xff3b3b, visor: 0xffffff },
    swatch: 'linear-gradient(90deg, #4b0b12, #ff3b3b)',
    img: './assets/ui/royale_banner.jpg',
  },
  {
    id: 'arctic',
    kind: 'skin',
    category: 'outfits',
    name: 'Arctic Angel',
    desc: 'Frost Ops Combat Suit',
    currency: 'gold',
    price: 1800,
    previewType: 'skin',
    palette: { body: 0xdbeafe, accent: 0x38bdf8, visor: 0x0f172a },
    swatch: 'linear-gradient(90deg, #cbd5e1, #38bdf8)',
    img: './assets/ui/char_moco.jpg',
  },
  {
    id: 'crimson',
    kind: 'skin',
    category: 'outfits',
    name: 'Crimson Viper',
    desc: 'Assault Spec Suit',
    currency: 'gold',
    price: 900,
    previewType: 'skin',
    palette: { body: 0x2b2434, accent: 0xff2b3a, visor: 0xffd27a },
    swatch: 'linear-gradient(90deg, #2b2434, #ff2b3a)',
    img: './assets/ui/char_hayato.jpg',
  },
  {
    id: 'gold',
    kind: 'skin',
    category: 'outfits',
    name: 'Booyah Gold',
    desc: 'Grandmaster Edition',
    currency: 'diamonds',
    price: 120,
    previewType: 'skin',
    palette: { body: 0x1e202c, accent: 0xffb32c, visor: 0xffe680 },
    swatch: 'linear-gradient(90deg, #1e202c, #ffb32c)',
    img: './assets/ui/char_kelly.jpg',
  },
  {
    id: 'scar_titan',
    kind: 'weapon',
    category: 'weapons',
    weaponId: 'rifle',
    gunKind: 'rifle',
    name: 'XM8 Level Max',
    desc: 'Assault Rifle · Rate +1',
    currency: 'diamonds',
    price: 150,
    previewType: 'weapon',
    accent: 0xffb32c,
    swatch: 'linear-gradient(90deg, #1f2937, #ffb32c)',
    img: './assets/aistudio/Free_Fire_Battle_Royale_Gun_Guide_EN_4_fb8eb72e.jpg',
  },
  {
    id: 'mp40_cobra',
    kind: 'weapon',
    category: 'weapons',
    weaponId: 'smg',
    gunKind: 'smg',
    name: 'UMP45 Evo',
    desc: 'SMG · Damage +2',
    currency: 'diamonds',
    price: 200,
    previewType: 'weapon',
    accent: 0xff2b3a,
    swatch: 'linear-gradient(90deg, #2a0e14, #ff2b3a)',
    img: './assets/ui/char_hayato.jpg',
  },
  {
    id: 'm1887_frost',
    kind: 'weapon',
    category: 'weapons',
    weaponId: 'shotgun',
    gunKind: 'shotgun',
    name: 'M1887 Frost',
    desc: 'Shotgun · Penetration +2',
    currency: 'gold',
    price: 2200,
    previewType: 'weapon',
    accent: 0x38bdf8,
    swatch: 'linear-gradient(90deg, #0f172a, #38bdf8)',
    img: './assets/aistudio/images__2__67e00210.jpg',
  },
  {
    id: 'ticket_pack',
    kind: 'ticket',
    category: 'vouchers',
    name: 'Royale Voucher ×3',
    desc: '3 Luck Royale Spins',
    currency: 'gold',
    price: 750,
    amount: 3,
    previewType: 'skin',
    palette: { body: 0x1c2538, accent: 0xffb32c, visor: 0xffe680 },
    swatch: 'linear-gradient(90deg, #ffb32c, #ff6b2b)',
    img: './assets/ui/royale_banner.jpg',
  },
  {
    id: 'diamond_crate',
    kind: 'ticket',
    category: 'vouchers',
    name: 'VIP Royale ×5',
    desc: '5 Luck Royale Spins',
    currency: 'diamonds',
    price: 90,
    amount: 5,
    previewType: 'skin',
    palette: { body: 0x1c2538, accent: 0x2de2c8, visor: 0xa8fff2 },
    swatch: 'linear-gradient(90deg, #2de2c8, #3b82f6)',
    img: './assets/ui/char_alok.jpg',
  },
];

export const ROYALE_MACHINES = {
  diamond: {
    id: 'diamond',
    title: 'DIAMOND ROYALE',
    subtitle: 'Red Criminal Mythic Bundle',
    spinCurrency: 'diamonds',
    cost1: 40,
    cost5: 180,
    grandPrize: {
      id: 'inferno',
      kind: 'skin',
      name: 'Red Criminal',
      previewType: 'skin',
      palette: { body: 0x8b0f1b, accent: 0xff3b3b, visor: 0xffffff },
      img: './assets/ui/royale_banner.jpg',
    },
    prizes: [
      { id: 'inferno', kind: 'skin', name: 'Red Criminal', tag: 'GRAND PRIZE', previewType: 'skin', palette: { body: 0x8b0f1b, accent: 0xff3b3b, visor: 0xffffff }, img: './assets/ui/royale_banner.jpg', color: '#ff3b3b' },
      { id: 'arctic', kind: 'skin', name: 'Arctic Angel', tag: 'EPIC', previewType: 'skin', palette: { body: 0xdbeafe, accent: 0x38bdf8, visor: 0x0f172a }, img: './assets/ui/char_moco.jpg', color: '#38bdf8' },
      { id: 'r_tkt2', kind: 'ticket', amount: 2, name: 'Voucher ×2', tag: 'TICKET', previewType: 'skin', palette: { body: 0x1e202c, accent: 0xffb32c, visor: 0xffe680 }, img: './assets/ui/char_kelly.jpg', color: '#ffb32c' },
      { id: 'r_g600', kind: 'gold', amount: 600, name: '600 Gold', tag: 'COINS', previewType: 'skin', palette: { body: 0x2b2434, accent: 0xffb32c, visor: 0xffe680 }, img: './assets/ui/char_alok.jpg', color: '#2de2c8' },
      { id: 'r_d30', kind: 'diamonds', amount: 30, name: '30 Diamonds', tag: 'GEMS', previewType: 'skin', palette: { body: 0x1c2538, accent: 0x38bdf8, visor: 0xa8fff2 }, img: './assets/ui/char_moco.jpg', color: '#9b6bff' },
      { id: 'r_g1200', kind: 'gold', amount: 1200, name: '1,200 Gold', tag: 'JACKPOT', previewType: 'skin', palette: { body: 0x1e202c, accent: 0xffd27a, visor: 0xffffff }, img: './assets/ui/char_hayato.jpg', color: '#ec4899' },
    ],
  },
  gold: {
    id: 'gold',
    title: 'GOLD ROYALE',
    subtitle: 'Booyah Gold Grandmaster Set',
    spinCurrency: 'gold',
    cost1: 300,
    cost5: 1350,
    grandPrize: {
      id: 'gold',
      kind: 'skin',
      name: 'Booyah Gold',
      previewType: 'skin',
      palette: { body: 0x1e202c, accent: 0xffb32c, visor: 0xffe680 },
      img: './assets/ui/char_kelly.jpg',
    },
    prizes: [
      { id: 'gold', kind: 'skin', name: 'Booyah Gold', tag: 'GRAND PRIZE', previewType: 'skin', palette: { body: 0x1e202c, accent: 0xffb32c, visor: 0xffe680 }, img: './assets/ui/char_kelly.jpg', color: '#ffb32c' },
      { id: 'crimson', kind: 'skin', name: 'Crimson Viper', tag: 'RARE', previewType: 'skin', palette: { body: 0x2b2434, accent: 0xff2b3a, visor: 0xffd27a }, img: './assets/ui/char_hayato.jpg', color: '#ff3b3b' },
      { id: 'g_tkt1', kind: 'ticket', amount: 1, name: 'Voucher ×1', tag: 'TICKET', previewType: 'skin', palette: { body: 0x1e202c, accent: 0x2de2c8, visor: 0xffffff }, img: './assets/ui/char_alok.jpg', color: '#2de2c8' },
      { id: 'g_450', kind: 'gold', amount: 450, name: '450 Gold', tag: 'COINS', previewType: 'skin', palette: { body: 0x262936, accent: 0xffb32c, visor: 0xffe680 }, img: './assets/ui/char_moco.jpg', color: '#3b82f6' },
      { id: 'g_800', kind: 'gold', amount: 800, name: '800 Gold', tag: 'BONUS', previewType: 'skin', palette: { body: 0x342654, accent: 0x9b6bff, visor: 0x7ef2ff }, img: './assets/ui/char_alok.jpg', color: '#9b6bff' },
      { id: 'g_d20', kind: 'diamonds', amount: 20, name: '20 Diamonds', tag: 'BONUS', previewType: 'skin', palette: { body: 0x1c2538, accent: 0x38bdf8, visor: 0xffffff }, img: './assets/ui/char_kelly.jpg', color: '#ec4899' },
    ],
  },
  weapon: {
    id: 'weapon',
    title: 'WEAPON ROYALE',
    subtitle: 'UMP45 Evo Skin',
    spinCurrency: 'diamonds',
    cost1: 35,
    cost5: 160,
    grandPrize: {
      id: 'mp40_cobra',
      kind: 'weapon',
      weaponId: 'smg',
      gunKind: 'smg',
      name: 'UMP45 Evo',
      previewType: 'weapon',
      accent: 0xff2b3a,
      img: './assets/ui/char_hayato.jpg',
    },
    prizes: [
      { id: 'mp40_cobra', kind: 'weapon', weaponId: 'smg', gunKind: 'smg', name: 'UMP45 Evo', tag: 'GRAND PRIZE', previewType: 'weapon', accent: 0xff2b3a, img: './assets/ui/char_hayato.jpg', color: '#ff3b3b' },
      { id: 'scar_titan', kind: 'weapon', weaponId: 'rifle', gunKind: 'rifle', name: 'XM8 Level Max', tag: 'EPIC', previewType: 'weapon', accent: 0xffb32c, img: './assets/aistudio/Free_Fire_Battle_Royale_Gun_Guide_EN_4_fb8eb72e.jpg', color: '#ffb32c' },
      { id: 'm1887_frost', kind: 'weapon', weaponId: 'shotgun', gunKind: 'shotgun', name: 'M1887 Frost', tag: 'RARE', previewType: 'weapon', accent: 0x38bdf8, img: './assets/aistudio/images__2__67e00210.jpg', color: '#38bdf8' },
      { id: 'w_tkt2', kind: 'ticket', amount: 2, name: 'Voucher ×2', tag: 'TICKET', previewType: 'weapon', gunKind: 'pistol', accent: 0xffb32c, img: './assets/ui/royale_banner.jpg', color: '#2de2c8' },
      { id: 'w_g750', kind: 'gold', amount: 750, name: '750 Gold', tag: 'COINS', previewType: 'weapon', gunKind: 'rifle', accent: 0x2de2c8, img: './assets/ui/char_kelly.jpg', color: '#9b6bff' },
      { id: 'w_d40', kind: 'diamonds', amount: 40, name: '40 Diamonds', tag: 'GEMS', previewType: 'weapon', gunKind: 'smg', accent: 0x9b6bff, img: './assets/ui/char_moco.jpg', color: '#ec4899' },
    ],
  },
};

export const REDEEM_CODES = {
  BOOYAH: { gold: 1200, diamonds: 40, tickets: 2, label: 'Booyah Supply Drop' },
  FF2026: { gold: 800, diamonds: 60, tickets: 1, label: 'Veteran Year Gift' },
  ENNVOER: { gold: 1800, diamonds: 50, tickets: 3, label: 'ENNVO ER Launch Pack' },
  ANILLOCERO: { gold: 1500, diamonds: 30, tickets: 3, label: 'Clock Tower Pack' },
};

export const DAILY_REWARDS = [
  { day: 1, label: '400 Gold', gold: 400, diamonds: 0, tickets: 0 },
  { day: 2, label: '1 Ticket', gold: 0, diamonds: 0, tickets: 1 },
  { day: 3, label: '600 Gold', gold: 600, diamonds: 0, tickets: 0 },
  { day: 4, label: '35 Diamonds', gold: 0, diamonds: 35, tickets: 0 },
  { day: 5, label: '2 Tickets', gold: 0, diamonds: 0, tickets: 2 },
  { day: 6, label: '1,000 Gold', gold: 1000, diamonds: 0, tickets: 0 },
  { day: 7, label: '80 Diamonds', gold: 250, diamonds: 80, tickets: 2 },
];

export const ELITE_PASS_TIERS = [
  { level: 1, title: 'Tactical Visor', reward: '+350 Gold', gold: 350, diamonds: 0, tickets: 0 },
  { level: 5, title: 'Cobra Emblem', reward: '+2 Tickets', gold: 0, diamonds: 0, tickets: 2 },
  { level: 10, title: 'Booyah Crate', reward: '+500 Gold · +25 Dia', gold: 500, diamonds: 25, tickets: 0 },
  { level: 15, title: 'Grandmaster Crest', reward: '+800 Gold · +40 Dia', gold: 800, diamonds: 40, tickets: 1 },
];

export function createInitialLobbyState() {
  return {
    profile: {
      name: 'SAKIB_PRO',
      uid: '2409815722',
      level: 63,
      guild: 'BRO_WORLD!!',
      region: 'BD · GRANDMASTER',
      language: 'English',
      yearBadge: '5Y',
      rankName: 'Heroic',
      likes: 24040,
      likedSelf: false,
      bio: 'BELIEVE IN KARMA',
      battleStyle: ['PEACEMAKER', 'CHAINKILLER'],
      socialStyle: ['PLAY TO WIN', 'SILENT KILLER'],
      matches: 418,
      wins: 136,
      kills: 1892,
      headshotPct: 58.4,
    },
    gold: 13460,
    diamonds: 250,
    tickets: 3,
    teamMode: 'solo',
    squadMembers: [],
    friends: [
      { id: 'f1', name: 'BIG_FAN_VAU', level: 68, rank: 'Grandmaster', status: 'Online', avatar: './assets/ui/char_alok.jpg', palette: { body: 0x1e202c, accent: 0xffb32c, visor: 0xffe680 } },
      { id: 'f2', name: 'KAMRUL_OP', level: 59, rank: 'Heroic', status: 'In Lobby', avatar: './assets/ui/char_hayato.jpg', palette: { body: 0x2b2434, accent: 0xff2b3a, visor: 0xffd27a } },
      { id: 'f3', name: 'RESHMA_YT', level: 61, rank: 'Diamond IV', status: 'Online', avatar: './assets/ui/char_moco.jpg', palette: { body: 0x342654, accent: 0x9b6bff, visor: 0x7ef2ff } },
      { id: 'f4', name: 'BHOOM_AWM', level: 55, rank: 'Heroic', status: 'In Lobby', avatar: './assets/ui/char_kelly.jpg', palette: { body: 0xdbeafe, accent: 0x38bdf8, visor: 0x0f172a } },
      { id: 'f5', name: 'RATUL_3D', level: 70, rank: 'Grandmaster', status: 'Online', avatar: './assets/ui/char_hayato.jpg', palette: { body: 0x4b0b12, accent: 0xff3b3b, visor: 0xffffff } },
    ],
    friendRequests: [
      { id: 'req1', name: 'TIGER_FF99', level: 52, rank: 'Platinum III' },
      { id: 'req2', name: 'SNIPER_BD', level: 64, rank: 'Heroic' },
    ],
    mails: [
      { id: 'm1', title: 'ENNVO ER 5Y Veteran Gift', body: 'Thank you for playing ENNVO ER! Claim your anniversary supply.', gold: 500, diamonds: 20, tickets: 1, claimed: false },
      { id: 'm2', title: 'CS-Ranked Weekly Bonus', body: 'Heroic tier maintenance bonus ready to collect.', gold: 400, diamonds: 0, tickets: 1, claimed: false },
    ],
    guild: {
      name: 'BRO_WORLD!!',
      level: 5,
      glory: 48200,
      checkedIn: false,
      members: [
        { name: 'SAKIB_PRO', role: 'Leader', glory: 14200 },
        { name: 'BIG_FAN_VAU', role: 'Officer', glory: 11850 },
        { name: 'KAMRUL_OP', role: 'Member', glory: 9400 },
        { name: 'BHOOM_AWM', role: 'Member', glory: 7100 },
      ],
    },
    chatMessages: [
      { channel: 'World', sender: 'KAMRUL_OP', text: 'Team Invite · CS-Ranked Bermuda!' },
      { channel: 'World', sender: 'RESHMA_YT', text: 'Need 1 rusher for Clock Tower 4v4' },
      { channel: 'Guild', sender: 'BIG_FAN_VAU', text: 'Guild tournament starts at 9:00 PM!' },
    ],
    activeCharacterId: 'kelly',
    characters: [
      {
        id: 'kelly',
        name: 'KELLY',
        role: 'Rusher',
        skillName: 'DASH',
        skillType: 'PASSIVE',
        skill: 'Sprinting speed increases by 6%.',
        awakenDesc: 'Awakening: Sprint for 4s to activate. First 1 shot on target inflicts 106% damage.',
        level: 4,
        favorite: true,
        unlocked: true,
        portrait: './assets/ui/char_kelly.jpg',
        palette: { body: 0x1e202c, accent: 0xffb32c, visor: 0xffe680 },
      },
      {
        id: 'alok',
        name: 'DJ PULSE',
        role: 'Support',
        skillName: 'DROP THE BEAT',
        skillType: 'ACTIVE',
        skill: 'Creates a 5m aura that increases movement speed by 15% and restores 5 HP/s.',
        awakenDesc: 'Aura notes pulse outward, sharing 10% speed boost with nearby squadmates.',
        level: 5,
        favorite: false,
        unlocked: false,
        portrait: './assets/ui/char_alok.jpg',
        palette: { body: 0x1c2538, accent: 0x2de2c8, visor: 0xa8fff2 },
      },
    ],
    activeWeaponId: 'rifle',
    ownedWeapons: ['rifle', 'smg', 'shotgun', 'pistol'],
    claimedDailyDays: [],
    redeemedCodes: [],
    passXp: 150,
    passPremium: false,
    claimedPassLevels: [],
  };
}

export function setTeamMode(state, modeId) {
  const mode = TEAM_MODES[modeId] || TEAM_MODES.squad;
  state.teamMode = mode.id;
  const maxFriends = Math.max(0, mode.max - 1);
  if (state.squadMembers.length > maxFriends) {
    state.squadMembers = state.squadMembers.slice(0, maxFriends);
  }
  return state.teamMode;
}

export function cycleTeamMode(state) {
  const order = ['solo', 'duo', 'squad'];
  const idx = order.indexOf(state.teamMode);
  const next = order[(idx + 1) % order.length];
  return setTeamMode(state, next);
}

export function inviteFriendToGroup(state, friendId) {
  const friend = state.friends.find((f) => f.id === friendId);
  if (!friend) return { ok: false, reason: 'Friend not found' };
  if (state.squadMembers.includes(friendId)) {
    return { ok: false, reason: 'Already in group' };
  }
  if (state.teamMode === 'solo') {
    state.teamMode = 'duo';
  } else if (state.teamMode === 'duo' && state.squadMembers.length >= 1) {
    state.teamMode = 'squad';
  }
  const maxFriends = TEAM_MODES[state.teamMode].max - 1;
  if (state.squadMembers.length >= maxFriends) {
    return { ok: false, reason: 'Squad is full (4/4)' };
  }
  state.squadMembers.push(friendId);
  state.chatMessages.push({
    channel: 'Team',
    sender: 'SYSTEM',
    text: `${friend.name} joined the squad (${state.squadMembers.length + 1}/${TEAM_MODES[state.teamMode].max})`,
  });
  return { ok: true, friend };
}

export function removeFriendFromGroup(state, friendId) {
  const idx = state.squadMembers.indexOf(friendId);
  if (idx === -1) return false;
  state.squadMembers.splice(idx, 1);
  return true;
}

export function levelUpCharacter(state, charId) {
  const ch = state.characters.find((c) => c.id === charId);
  if (!ch) return { ok: false, message: 'Character not found' };
  if (ch.level >= 6) return { ok: false, message: `${ch.name} is already Max Lv.6` };
  const cost = ch.level * 250;
  if (state.gold < cost) return { ok: false, message: `Need ${cost} Gold to Level Up` };
  state.gold -= cost;
  ch.level += 1;
  return { ok: true, message: `${ch.name} upgraded to Lv.${ch.level}!` };
}

export function toggleFavoriteCharacter(state, charId) {
  const ch = state.characters.find((c) => c.id === charId);
  if (!ch) return false;
  ch.favorite = !ch.favorite;
  return ch.favorite;
}

export function likeProfile(state) {
  if (state.profile.likedSelf) return false;
  state.profile.likedSelf = true;
  state.profile.likes += 1;
  return true;
}

export function buyStoreItem(state, itemId, unlockedSkinsSet) {
  const item = STORE_ITEMS.find((i) => i.id === itemId);
  if (!item) return { ok: false, message: 'Item not found' };
  if (item.kind === 'skin' && unlockedSkinsSet.has(item.id)) {
    return { ok: false, message: 'Already owned' };
  }
  if (item.kind === 'weapon' && unlockedSkinsSet.has(item.id)) {
    return { ok: false, message: 'Already owned' };
  }
  if (item.currency === 'diamonds') {
    if (state.diamonds < item.price) return { ok: false, message: `Need ${item.price} Diamonds` };
    state.diamonds -= item.price;
  } else {
    if (state.gold < item.price) return { ok: false, message: `Need ${item.price} Gold` };
    state.gold -= item.price;
  }
  if (item.kind === 'skin') {
    unlockedSkinsSet.add(item.id);
    return { ok: true, message: `Unlocked & Equipped ${item.name}!`, equipSkinId: item.id };
  }
  if (item.kind === 'weapon') {
    unlockedSkinsSet.add(item.id);
    if (item.weaponId) state.activeWeaponId = item.weaponId;
    return { ok: true, message: `Unlocked & Equipped ${item.name}!`, equipWeaponId: item.weaponId };
  }
  if (item.kind === 'ticket') {
    state.tickets += item.amount || 1;
    return { ok: true, message: `Added +${item.amount || 1} Royale Tickets` };
  }
  return { ok: true, message: `Purchased ${item.name}` };
}

export function resolveRoyaleSpin(state, machineId, count, unlockedSet, useTicket = false, rngFn = Math.random) {
  const machine = ROYALE_MACHINES[machineId] || ROYALE_MACHINES.diamond;
  const spins = count === 5 ? 5 : 1;
  if (useTicket && spins === 1) {
    if (state.tickets < 1) return { ok: false, message: 'No Royale Tickets left' };
    state.tickets -= 1;
  } else {
    const cost = spins === 5 ? machine.cost5 : machine.cost1;
    if (machine.spinCurrency === 'diamonds') {
      if (state.diamonds < cost) return { ok: false, message: `Need ${cost} Diamonds` };
      state.diamonds -= cost;
    } else {
      if (state.gold < cost) return { ok: false, message: `Need ${cost} Gold` };
      state.gold -= cost;
    }
  }

  const rewards = [];
  let grandUnlocked = null;
  for (let i = 0; i < spins; i++) {
    const roll = rngFn();
    const locked = machine.prizes.filter((p) => (p.kind === 'skin' || p.kind === 'weapon') && !unlockedSet.has(p.id));
    if (locked.length > 0 && roll < (spins === 5 ? 0.42 : 0.34)) {
      const won = locked[0];
      unlockedSet.add(won.id);
      rewards.push(won);
      grandUnlocked = won;
    } else {
      const fallbacks = machine.prizes.filter((p) => p.kind === 'gold' || p.kind === 'diamonds' || p.kind === 'ticket');
      const pick = fallbacks[Math.floor(rngFn() * fallbacks.length)] || machine.prizes.at(-1);
      if (pick.kind === 'gold') state.gold += pick.amount || 400;
      else if (pick.kind === 'diamonds') state.diamonds += pick.amount || 20;
      else if (pick.kind === 'ticket') state.tickets += pick.amount || 1;
      rewards.push(pick);
    }
  }
  const topReward = grandUnlocked || rewards[rewards.length - 1];
  return {
    ok: true,
    rewards,
    topReward,
    grandUnlocked,
    message: grandUnlocked
      ? `JACKPOT! Unlocked ${grandUnlocked.name}!`
      : spins > 1
        ? `5× Spin Won: ${rewards.map((r) => r.name).join(', ')}`
        : `Won ${topReward.name}!`,
  };
}

export function claimDailyDay(state, day) {
  const reward = DAILY_REWARDS.find((d) => d.day === day);
  if (!reward) return { ok: false, message: 'Invalid day' };
  if (state.claimedDailyDays.includes(day)) return { ok: false, message: 'Already claimed' };
  state.claimedDailyDays.push(day);
  state.gold += reward.gold;
  state.diamonds += reward.diamonds;
  state.tickets += reward.tickets;
  state.passXp += 25;
  return { ok: true, message: `Day ${day} claimed: ${reward.label}` };
}

export function redeemPromoCode(state, rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) return { ok: false, message: 'Enter a redeem code' };
  const reward = REDEEM_CODES[code];
  if (!reward) return { ok: false, message: 'Invalid code (try BOOYAH, FF2026, ENNVOER)' };
  if (state.redeemedCodes.includes(code)) return { ok: false, message: `Code ${code} already redeemed` };
  state.redeemedCodes.push(code);
  state.gold += reward.gold;
  state.diamonds += reward.diamonds;
  state.tickets += reward.tickets;
  return {
    ok: true,
    message: `${reward.label}: +${reward.gold} Gold, +${reward.diamonds} Dia, +${reward.tickets} Tickets`,
  };
}

export function claimPassTier(state, level) {
  const tier = ELITE_PASS_TIERS.find((t) => t.level === level);
  if (!tier) return { ok: false, message: 'Tier not found' };
  const currentLevel = Math.floor(state.passXp / 10) + 1;
  if (currentLevel < level) return { ok: false, message: `Reach Pass Lv.${level} first` };
  if (state.claimedPassLevels.includes(level)) return { ok: false, message: 'Already claimed' };
  state.claimedPassLevels.push(level);
  state.gold += tier.gold;
  state.diamonds += tier.diamonds;
  state.tickets += tier.tickets;
  return { ok: true, message: `Claimed Lv.${level}: ${tier.title} (${tier.reward})` };
}

export function claimMailReward(state, mailId) {
  const mail = state.mails.find((m) => m.id === mailId);
  if (!mail) return { ok: false, message: 'Mail not found' };
  if (mail.claimed) return { ok: false, message: 'Already claimed' };
  mail.claimed = true;
  state.gold += mail.gold;
  state.diamonds += mail.diamonds;
  state.tickets += mail.tickets;
  return { ok: true, message: `Collected +${mail.gold} Gold, +${mail.diamonds} Dia` };
}

export function acceptFriendRequest(state, reqId) {
  const idx = state.friendRequests.findIndex((r) => r.id === reqId);
  if (idx === -1) return null;
  const req = state.friendRequests.splice(idx, 1)[0];
  const added = {
    id: `f_${req.id}`,
    name: req.name,
    level: req.level,
    rank: req.rank,
    status: 'Online',
    avatar: './assets/ui/char_moco.jpg',
    palette: { body: 0x263248, accent: 0x2de2c8, visor: 0xffffff },
  };
  state.friends.push(added);
  return added;
}

export function addFriendByName(state, rawName) {
  const name = String(rawName || '').trim().toUpperCase().replace(/\s+/g, '_');
  if (name.length < 3) return { ok: false, message: 'Name must be at least 3 characters' };
  if (state.friends.some((f) => f.name.toUpperCase() === name)) {
    return { ok: false, message: `${name} is already on your friend list` };
  }
  const friend = {
    id: `f_${Date.now()}_${state.friends.length}`,
    name: name.slice(0, 14),
    level: 48 + ((name.length * 7) % 22),
    rank: 'Heroic',
    status: 'Online',
    avatar: './assets/ui/char_kelly.jpg',
    palette: { body: 0x1f2937, accent: 0xffb32c, visor: 0x2de2c8 },
  };
  state.friends.unshift(friend);
  return { ok: true, friend };
}

export function postChatMessage(state, channel, rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;
  const validChannel = channel === 'Team' ? 'Team' : channel === 'Guild' ? 'Guild' : 'World';
  const msg = {
    channel: validChannel,
    sender: state.profile.name,
    text: text.slice(0, 80),
  };
  state.chatMessages.push(msg);
  if (state.chatMessages.length > 30) state.chatMessages.shift();
  return msg;
}
