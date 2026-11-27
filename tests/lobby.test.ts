import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialLobbyState,
  setTeamMode,
  cycleTeamMode,
  inviteFriendToGroup,
  removeFriendFromGroup,
  buyStoreItem,
  claimDailyDay,
  redeemPromoCode,
  claimPassTier,
  claimMailReward,
  acceptFriendRequest,
  addFriendByName,
  postChatMessage,
  levelUpCharacter,
  toggleFavoriteCharacter,
  likeProfile,
  resolveRoyaleSpin,
} from '../public/js/lobby.js';

test('team mode switching & friend group invite auto-upgrade and clamping work like Free Fire', () => {
  const s = createInitialLobbyState();
  setTeamMode(s, 'solo');
  assert.equal(s.teamMode, 'solo');

  // Inviting a friend while Solo upgrades to Duo and adds them
  const inv1 = inviteFriendToGroup(s, 'f1');
  assert.equal(inv1.ok, true);
  assert.equal(s.teamMode, 'duo');
  assert.deepEqual(s.squadMembers, ['f1']);

  // Inviting a 2nd friend upgrades Duo to Squad
  const inv2 = inviteFriendToGroup(s, 'f2');
  assert.equal(inv2.ok, true);
  assert.equal(s.teamMode, 'squad');
  assert.deepEqual(s.squadMembers, ['f1', 'f2']);

  // Inviting 3rd friend succeeds (4/4), 4th friend is rejected as full
  assert.equal(inviteFriendToGroup(s, 'f3').ok, true);
  assert.equal(inviteFriendToGroup(s, 'f4').ok, false);

  // Switching back to Duo trims squad to max 1 friend; Solo clears squad
  setTeamMode(s, 'duo');
  assert.equal(s.squadMembers.length, 1);
  setTeamMode(s, 'solo');
  assert.equal(s.squadMembers.length, 0);

  // Cycling modes goes solo -> duo -> squad -> solo
  assert.equal(cycleTeamMode(s), 'duo');
  assert.equal(cycleTeamMode(s), 'squad');
  assert.equal(cycleTeamMode(s), 'solo');

  inviteFriendToGroup(s, 'f1');
  assert.equal(removeFriendFromGroup(s, 'f1'), true);
  assert.equal(s.squadMembers.length, 0);
});

test('store purchases, royale spins, daily redeem, promo codes, elite pass, mail, friends, world chat, character & profile actions work accurately', () => {
  const s = createInitialLobbyState();
  const unlocked = new Set(['cyan', 'crimson', 'gold', 'violet']);

  // Store purchase with Diamonds unlocks Red Criminal
  const startDia = s.diamonds;
  const buy1 = buyStoreItem(s, 'inferno', unlocked);
  assert.equal(buy1.ok, true);
  assert.equal(unlocked.has('inferno'), true);
  assert.equal(s.diamonds, startDia - 180);

  // Duplicate skin purchase rejected
  assert.equal(buyStoreItem(s, 'inferno', unlocked).ok, false);

  // Store purchase of weapon with Gold unlocks and equips it
  const gBeforeWep = s.gold;
  const buyWep = buyStoreItem(s, 'm1887_frost', unlocked);
  assert.equal(buyWep.ok, true);
  assert.equal(unlocked.has('m1887_frost'), true);
  assert.equal(s.activeWeaponId, 'shotgun');
  assert.equal(s.gold, gBeforeWep - 2200);

  // Luck Royale Diamond & Weapon & Gold spins (deterministic RNG)
  const ticketsBefore = s.tickets;
  const tktSpin = resolveRoyaleSpin(s, 'diamond', 1, unlocked, true, () => 0.1);
  assert.equal(tktSpin.ok, true);
  assert.equal(s.tickets, ticketsBefore - 1);
  assert.equal(tktSpin.grandUnlocked?.id, 'arctic');
  assert.equal(unlocked.has('arctic'), true);

  const diaBeforeWep = s.diamonds;
  const wepSpin = resolveRoyaleSpin(s, 'weapon', 1, unlocked, false, () => 0.1);
  assert.equal(wepSpin.ok, true);
  assert.equal(s.diamonds, diaBeforeWep - 35);
  assert.equal(wepSpin.grandUnlocked?.id, 'mp40_cobra');

  const gBeforeSpin = s.gold;
  const gold5Spin = resolveRoyaleSpin(s, 'gold', 5, unlocked, false, () => 0.9);
  assert.equal(gold5Spin.ok, true);
  assert.equal(gold5Spin.rewards.length, 5);
  assert.ok(s.gold !== gBeforeSpin);

  // Daily redeem Day 1 grants Gold and prevents double-claim
  const g0 = s.gold;
  const d1 = claimDailyDay(s, 1);
  assert.equal(d1.ok, true);
  assert.equal(s.gold, g0 + 400);
  assert.equal(claimDailyDay(s, 1).ok, false);

  // Promo code redeem grants Gold, Diamonds, Tickets once
  const r1 = redeemPromoCode(s, 'booyah');
  assert.equal(r1.ok, true);
  assert.equal(redeemPromoCode(s, 'BOOYAH').ok, false);
  assert.equal(redeemPromoCode(s, 'INVALID999').ok, false);

  // Elite pass tier claim
  const p1 = claimPassTier(s, 1);
  assert.equal(p1.ok, true);
  assert.equal(claimPassTier(s, 1).ok, false);

  // Mail claim
  const m1 = claimMailReward(s, 'm1');
  assert.equal(m1.ok, true);
  assert.equal(claimMailReward(s, 'm1').ok, false);

  // Accept friend request & add custom friend
  const friendCountBefore = s.friends.length;
  const acc = acceptFriendRequest(s, 'req1');
  assert.ok(acc);
  assert.equal(s.friends.length, friendCountBefore + 1);
  const added = addFriendByName(s, 'NEW_PLAYER');
  assert.equal(added.ok, true);
  assert.equal(s.friends[0].name, 'NEW_PLAYER');

  // Post World & Guild Chat
  const msg = postChatMessage(s, 'World', 'Anyone for CS Rank?');
  assert.equal(msg?.channel, 'World');
  assert.equal(s.chatMessages.at(-1)?.text, 'Anyone for CS Rank?');
  const gmsg = postChatMessage(s, 'Guild', 'GG squad');
  assert.equal(gmsg?.channel, 'Guild');

  // Character level-up, favorite, and profile like
  const kelly = s.characters.find((c) => c.id === 'kelly');
  assert.ok(kelly);
  const lvlBefore = kelly.level;
  assert.equal(levelUpCharacter(s, 'kelly').ok, true);
  assert.equal(kelly.level, lvlBefore + 1);
  assert.equal(toggleFavoriteCharacter(s, 'alok'), true);
  assert.equal(likeProfile(s), true);
  assert.equal(likeProfile(s), false);
});
