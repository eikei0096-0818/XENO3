const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle
} = require("discord.js");

const CARD_LIST = [
  1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 10
];

const CARD_NAME = {
  1: "少年(革命)",
  2: "兵士(捜査)",
  3: "占師(透視)",
  4: "乙女(守護)",
  5: "死神(疫病)",
  6: "貴族(対面・決闘)",
  7: "賢者(選択)",
  8: "精霊(交換)",
  9: "皇帝(公開処刑)",
  10: "英雄(潜伏・転生)"
};

function cardText(n) {
  return `${n}:${CARD_NAME[n]}`;
}

function shuffle(array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
}

function drawButtonRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("draw")
      .setLabel("ドロー")
      .setStyle(ButtonStyle.Primary)
  );
}

function slotToIndex(str) {
  if (!str) return null;
  const s = str.toUpperCase();

  if (s === "A") return 1;
  if (s === "B") return 2;
  if (s === "C") return 3;

  const n = Number(str);
  if (!isNaN(n)) return n;

  return null;
}

function indexToSlot(i) {
  return ["", "A", "B", "C"][i] || i;
}

// ★ 追加：autoResultのreplyTextを捨てずにまとめるヘルパー
function mergeAutoResult(playedText, autoResult) {
  if (typeof autoResult === "object" && autoResult.end) {
    return autoResult;
  }

  const replyText = (typeof autoResult === "object" && autoResult.replyText)
    ? `${playedText}\n${autoResult.replyText}`
    : playedText;

  const followUp = typeof autoResult === "object"
    ? autoResult.followUp
    : (typeof autoResult === "string" ? autoResult : undefined);

  return { replyText, followUp };
}

class XenoGame {

  async autoTargetIfTwoPlayers() {
    const alive = this.alivePlayers();
    if (alive.length !== 2) return null;

    const actor = this.players.find(p => p.id === this.pending.from);
    const target = alive.find(p => p.id !== actor.id);

    return target.id;
  }

  constructor(channel, hostId, onExpire) {
    this.discard = [];
    this.channel = channel;
    this.players = [];
    this.turn = 0;
    this.started = false;
    this.deck = [];
    this.reincarnationCard = null;
    this.state = "TURN_START";
    this.pending = null;
    this.protectionLost = null;
    this.hostId = hostId;
    this.createdAt = Date.now();
    this.timer = null;
    this.maxPlayers = 4;
    this.drawMessageId = null;
    // 使用時
    // { type, from, target, step, data }
    this.privateLogs = new Map();
    this.onExpire = onExpire;
  }

  addPlayer(user) {

    if (this.started) {
      return { error: "すでに開始済みです" };
    }

    if (this.players.length >= this.maxPlayers) {
      return { error: "これ以上参加できません" };
    }

    if (this.players.find(p => p.id === user.id)) {
      return { error: "参加済みです" };
    }

    this.players.push({
      id: user.id,
      name: user.username,
      hand: [],
      alive: true,
      protected: false,
      sage: false,
      field: []
    });

    return `${user.username} が参加しました（現在 ${this.players.length}人）`;
  }

  async start(client) {

    if (this.started) {
      return { error: "すでにゲームは開始されています" };
    }

    if (this.players.length < 2) {
      return { error: "2人以上必要です" };
    }

    this.started = true;

    // デッキ生成
    this.deck = [...CARD_LIST];
    shuffle(this.deck);

    // 転生札
    this.reincarnationCard = this.deck.pop();

    // 初期手札配布
    for (const p of this.players) {
      p.hand.push(this.deck.pop());

      const user = await client.users.fetch(p.id);
      user.send(`あなたの初期手札は ${cardText(p.hand[0])}`);
    }

    this.turn = 0;
    this.state = "TURN_START";
    this.discard = [];

    const text = `ゲーム開始！\n最初の手番: ${this.currentPlayer().name} (下のボタンでドロー)`;

    const msg = await this.channel.send({
      content: text,
      components: [drawButtonRow()]
    });

    this.drawMessageId = msg.id;

    if (this.timer) {
      clearTimeout(this.timer);
    }

    this.timer = setTimeout(async () => {

      if (!this.started) return;

      this.started = false;
      this.state = "GAME_END";

      if (this.onExpire) {
        this.onExpire();
      }

      await this.channel.send(
        "⏱️ ゲーム時間が60分を超えたため部屋を削除しました"
      );

    }, 60 * 60 * 1000);

    return null;
  }

  async play(client, userId, index) {

    const me = this.players.find(p => p.id === userId);
    if (!me || !me.alive) {
      return {
        error: "あなたは脱落しています"
      };
    }

    if (this.state !== "WAIT_PLAY") {
      return {
        error: "今はカードを出せません"
      };
    }

    const player = this.currentPlayer();
    if (player.id !== userId) {
      return {
        error: "あなたのターンではありません"
      };
    }

    if (index < 1 || index > player.hand.length) {
      return {
        error: "その番号のカードはありません"
      };
    }

    const card = player.hand[index - 1];
    if (card === 10) {
      return {
        error: "そのカードは使用できません"
      };
    }

    player.hand.splice(index - 1, 1);
    this.discard.push(card);
    player.field.push(card);

    this.state = "RESOLVE";
    return this.resolveCard(client, player, card);
  }

  currentPlayer() {
    if (this.players.length === 0) return null;
    return this.players[this.turn % this.players.length];
  }

  async draw(client, userId) {

    if (this.lock) return { error: "処理中です" };
    this.lock = true;

    try {

      const me = this.players.find(p => p.id === userId);
      if (!me || !me.alive) {
        return { error: "あなたは脱落しているためドローできません" };
      }

      if (this.state !== "TURN_START") {
        return { error: "今はドローできません" };
      }

      const player = this.currentPlayer();
      if (player.id !== userId) {
        return { error: "あなたのターンではありません" };
      }

      if (this.deck.length === 0) {

        const win = this.checkWinner();

        this.state = "GAME_END";

        return {
          end: true,
          message: "山札切れでゲーム終了",
          winners: win?.winners ?? []
        };
      }

      // ===== 賢者ドロー =====
      if (player.sage) {

        player.sage = false;

        const count = Math.min(3, this.deck.length);

        if (count === 0) {
          player.sage = false;
          return this.nextTurn();
        }

        if (count === 0) return "山札がありません";

        const peek = [];
        for (let i = 0; i < count; i++) {
          peek.push(this.deck.pop());
        }

        // DMで選択させる
        const user = await client.users.fetch(player.id);
        const text =
          `🎓賢者の力で引くカードを選べます\n` +
          peek.map((c, i) => `${indexToSlot(i + 1)}は ${cardText(c)}`).join("\n");

        user.send(text).catch(() => { });
        this.setPrivateLog(player.id, text);

        this.pending = {
          type: "sage_draw",
          from: player.id,
          choices: peek
        };

        this.state = "WAIT_CHOOSE";
        return {
          text: `${player.name} は 最大3枚のカードの情報を**視れ**る。\n\`/choose A,B,C\`で引くカードを選択`
        };
      }

      // ===== 通常ドロー =====
      const card = this.deck.pop();
      player.hand.push(card);
      shuffle(player.hand);

      const user = await client.users.fetch(player.id);
      user.send(`${cardText(card)} をドロー\nあなたの手札\n${player.hand.map((c, i) => `${indexToSlot(i + 1)}は ${cardText(c)}`).join("\n")}`);

      this.state = "WAIT_PLAY";
      return {
        text: `${player.name} がドローした。カードを選んで \`/play A,B\``
      };
    } finally {
      this.lock = false;
    }
  }

  nextTurn() {

    if (this.state === "GAME_END") return "ゲーム終了";

    const total = this.players.length;

    for (let i = 0; i < total; i++) {
      this.turn = (this.turn + 1) % total;
      if (this.players[this.turn].alive) {
        break;
      }
    }

    this.state = "TURN_START";

    const player = this.currentPlayer();
    if (!player) return "ゲーム終了";

    let protectionText = "";

    if (player.protected) {
      player.protected = false;
      protectionText += `${player.name} の乙女の加護が消えた\n--------------------\n`;
    }

    let text = "";

    if (protectionText) {
      text += protectionText;
    }

    text += this.showField();
    text += `\n次の手番: ${player.name}（下のボタンでドロー)`;

    return {
      text,
      components: [drawButtonRow()]
    };
  }

  checkWinner() {
    const alive = this.players.filter(p => p.alive);

    // 🔥 最後の生存者
    if (alive.length === 1) {
      return {
        winners: [alive[0].id]
      };
    }

    // 🔥 山札切れ判定
    if (this.deck.length === 0) {

      let max = -1;
      let winners = [];

      for (const p of alive) {
        const v = p.hand[0];
        if (v > max) {
          max = v;
          winners = [p];
        } else if (v === max) {
          winners.push(p);
        }
      }

      // 引き分け
      if (winners.length === alive.length) {
        return {
          winners: winners.map(p => p.id)
        };
      }

      return {
        winners: winners.map(p => p.id)
      };
    }

    return null;
  }

  async resolveCard(client, player, card) {

    // ===== 少年（革命）=====
    if (card === 1) {
      const count = this.discard.filter(c => c === 1).length;

      if (count === 1) {
        const win = this.checkWinner();
        if (win) {
          this.state = "GAME_END";
          return {
            end: true,
            message: "ゲーム終了",
            winners: win.winners
          };
        }

        const next = this.nextTurn();
        return {
          replyText: `${player.name} は ${cardText(1)} を出した\n革命はまだ起きない…`,
          followUp: next
        };
      }

      this.state = "WAIT_TARGET";
      this.pending = { type: "revolution", from: player.id };

      const autoTargetId = await this.autoTargetIfTwoPlayers();
      if (autoTargetId) {
        const autoResult = await this.selectTarget(client, player.id, autoTargetId);
        // ★ 修正：mergeAutoResultでreplyTextを捨てない
        return mergeAutoResult(`${player.name} は ${cardText(1)} を出した\n生存プレイヤーが残り2名なので対象が自動選択された`, autoResult);
      }

      return {
        replyText: `${player.name} は ${cardText(1)} を出した`,
        followUp: "革命の対象を指定: `/target @ユーザー`"
      };
    }

    // ===== 兵士 =====
    if (card === 2) {
      this.state = "WAIT_TARGET";
      this.pending = { type: "soldier", from: player.id };

      const autoTargetId = await this.autoTargetIfTwoPlayers();
      if (autoTargetId) {
        const autoResult = await this.selectTarget(client, player.id, autoTargetId);
        // ★ 修正：mergeAutoResultでreplyTextを捨てない
        return mergeAutoResult(`${player.name} は ${cardText(2)} を出した\n生存プレイヤーが残り2名なので対象が自動選択された`, autoResult);
      }

      return {
        replyText: `${player.name} は ${cardText(2)} を出した`,
        followUp: "捜査の対象を指定: `/target @ユーザー`"
      };
    }

    // ===== 占師 =====
    if (card === 3) {
      this.state = "WAIT_TARGET";
      this.pending = { type: "seer", from: player.id };

      const autoTargetId = await this.autoTargetIfTwoPlayers();
      if (autoTargetId) {
        const autoResult = await this.selectTarget(client, player.id, autoTargetId);
        // ★ 修正：mergeAutoResultでreplyTextを捨てない
        return mergeAutoResult(`${player.name} は ${cardText(3)} を出した\n生存プレイヤーが残り2名なので対象が自動選択された`, autoResult);
      }

      return {
        replyText: `${player.name} は ${cardText(3)} を出した`,
        followUp: "占う対象を指定: `/target @ユーザー`"
      };
    }

    // ===== 乙女 =====
    if (card === 4) {
      player.protected = true;

      const win = this.checkWinner();
      if (win) {
        this.state = "GAME_END";
        return {
          end: true,
          message: "ゲーム終了",
          winners: win.winners
        };
      }

      const next = this.nextTurn();
      return {
        replyText: `${player.name} は ${cardText(4)} を出した\n${player.name} は次の自分のターンまで無敵になった`,
        followUp: next
      };
    }

    // ===== 死神（疫病）=====
    if (card === 5) {
      this.state = "WAIT_TARGET";
      this.pending = { type: "plague", from: player.id, step: 0, data: {} };

      const autoTargetId = await this.autoTargetIfTwoPlayers();
      if (autoTargetId) {
        const autoResult = await this.selectTarget(client, player.id, autoTargetId);
        // ★ 修正：mergeAutoResultでreplyTextを捨てない
        return mergeAutoResult(`${player.name} は ${cardText(5)} を出した\n生存プレイヤーが残り2名なので対象が自動選択された`, autoResult);
      }

      return {
        replyText: `${player.name} は ${cardText(5)} を出した`,
        followUp: "疫病の対象を指定: `/target @ユーザー`"
      };
    }


    // ===== 貴族（決闘）=====
    if (card === 6) {
      this.state = "WAIT_TARGET";
      this.pending = { type: "duel", from: player.id, step: 0, data: {} };

      const autoTargetId = await this.autoTargetIfTwoPlayers();
      if (autoTargetId) {
        const autoResult = await this.selectTarget(client, player.id, autoTargetId);
        // ★ 修正：mergeAutoResultでreplyTextを捨てない
        return mergeAutoResult(`${player.name} は ${cardText(6)} を出した\n生存プレイヤーが残り2名なので対象が自動選択された`, autoResult);
      }

      return {
        replyText: `${player.name} は ${cardText(6)} を出した`,
        followUp: "対面または決闘する対象を指定: `/target @ユーザー`"
      };
    }

    // ===== 賢者（選択）=====
    if (card === 7) {
      player.sage = true;

      const win = this.checkWinner();
      if (win) {
        this.state = "GAME_END";
        return {
          end: true,
          message: "ゲーム終了",
          winners: win.winners
        };
      }

      const next = this.nextTurn();
      return {
        replyText: `${player.name} は ${cardText(7)} を出した\n${player.name} は次のターン最大3枚のカードの情報を**視る**ことができる`,
        followUp: next
      };
    }

    // ===== 精霊（交換）=====
    if (card === 8) {
      this.state = "WAIT_TARGET";
      this.pending = { type: "spirit", from: player.id, step: 0, data: {} };

      const autoTargetId = await this.autoTargetIfTwoPlayers();
      if (autoTargetId) {
        const autoResult = await this.selectTarget(client, player.id, autoTargetId);
        // ★ 修正：mergeAutoResultでreplyTextを捨てない
        return mergeAutoResult(`${player.name} は ${cardText(8)} を出した\n生存プレイヤーが残り2名なので対象が自動選択された`, autoResult);
      }

      return {
        replyText: `${player.name} は ${cardText(8)} を出した`,
        followUp: "交換する対象を指定: `/target @ユーザー`"
      };
    }

    // ===== 皇帝（公開処刑）=====
    if (card === 9) {
      this.state = "WAIT_TARGET";
      this.pending = { type: "emperor", from: player.id, step: 0, data: {} };

      const autoTargetId = await this.autoTargetIfTwoPlayers();
      if (autoTargetId) {
        const autoResult = await this.selectTarget(client, player.id, autoTargetId);
        // ★ 修正：mergeAutoResultでreplyTextを捨てない
        return mergeAutoResult(`${player.name} は ${cardText(9)} を出した\n生存プレイヤーが残り2名なので対象が自動選択された`, autoResult);
      }

      return {
        replyText: `${player.name} は ${cardText(9)} を出した`,
        followUp: "公開処刑の対象を指定: `/target @ユーザー`"
      };
    }

    // それ以外
    const win = this.checkWinner();
    if (win) {
      this.state = "GAME_END";
      return {
        end: true,
        message: "ゲーム終了",
        winners: win.winners
      };
    }

    const next = this.nextTurn();

    if (this.state === "RESOLVE") {
      return next;
    }

    return {
      replyText: `${player.name} はカードを出した`,
      followUp: next
    };
  }

  async selectTarget(client, userId, targetId) {
    if (!this.pending || this.pending.from !== userId) return "あなたは選択できません";
    if (this.state !== "WAIT_TARGET") return "今は対象を選ぶタイミングではありません";
    if (this.pending.from !== userId) return "あなたは選択できません";
    if (userId === targetId) return "自分は選べません";

    const target = this.players.find(p => p.id === targetId && p.alive);
    if (!target) return "そのプレイヤーはいません";

    // ===== 少年（革命）=====
    if (this.pending.type === "revolution") {

      const me = this.players.find(p => p.id === userId);

      if (target.protected) {
        this.pending = null;

        const win = this.checkWinner();
        if (win) {
          this.state = "GAME_END";
          return {
            end: true,
            message: "ゲーム終了",
            winners: win.winners
          };
        }

        const next = this.nextTurn();

        return {
          replyText: "しかし乙女の加護で防がれた！",
          followUp: next
        };
      }

      if (this.deck.length === 0) {
        this.pending = null;
        // ★ 修正：channel.sendをやめてreplyTextで返す
        const win = this.checkWinner();
        if (win) {
          this.state = "GAME_END";
          return {
            end: true,
            message: "ゲーム終了",
            winners: win.winners
          };
        }

        const next = this.nextTurn();
        return {
          replyText: "山札がないため革命はできなかった",
          followUp: next
        };
      }

      // ドロー
      const draw = this.deck.pop();
      target.hand.push(draw);

      // 全体公開
      shuffle(target.hand);

      this.pending.target = target.id;
      this.state = "WAIT_CHOOSE";

      return {
        replyText:
          `--------------------\n🔥革命🔥\n${target.name} の手札\nAは ${cardText(target.hand[0])}\nBは ${cardText(target.hand[1])}`,
        followUp: "捨てさせる番号を選択: \`/choose A,B\`"
      };
    }

    // ===== 兵士 =====
    if (this.pending.type === "soldier") {
      // 守護チェック
      if (target.protected) {
        this.pending = null;

        const win = this.checkWinner();
        if (win) {
          this.state = "GAME_END";
          return {
            end: true,
            message: "ゲーム終了",
            winners: win.winners
          };
        }

        const next = this.nextTurn();

        return {
          replyText: "しかし乙女の加護で防がれた！",
          followUp: next
        };
      }

      this.pending.target = targetId;
      this.state = "WAIT_GUESS";
      return "数字を宣言: \`/guess 数字\`";
    }

    // ===== 占師 =====
    if (this.pending.type === "seer") {

      const player = this.players.find(p => p.id === userId);

      // 守護チェック
      if (target.protected) {
        this.pending = null;

        const win = this.checkWinner();
        if (win) {
          this.state = "GAME_END";
          return {
            end: true,
            message: "ゲーム終了",
            winners: win.winners
          };
        }

        const next = this.nextTurn();

        return {
          replyText: "しかし乙女の加護で防がれた！",
          followUp: next
        };
      }

      const user = await client.users.fetch(userId);
      const text = `🔮 ${target.name} の手札は ${cardText(target.hand[0])} です`;

      user.send(text).catch(() => { });
      this.setPrivateLog(userId, text);

      this.pending = null;

      const win = this.checkWinner();
      if (win) {
        this.state = "GAME_END";
        return {
          end: true,
          message: "ゲーム終了",
          winners: win.winners
        };
      }

      const next = this.nextTurn();

      return {
        replyText: `${player.name} は ${target.name} の手札を占った`,
        followUp: next
      };
    }

    // ===== 死神 =====
    if (this.pending.type === "plague") {

      const me = this.players.find(p => p.id === userId);

      // 守護チェック
      if (target.protected) {
        this.pending = null;

        const win = this.checkWinner();
        if (win) {
          this.state = "GAME_END";
          return {
            end: true,
            message: "ゲーム終了",
            winners: win.winners
          };
        }

        const next = this.nextTurn();

        return {
          replyText: "しかし乙女の加護で防がれた！",
          followUp: next
        };
      }

      // ドローさせる
      if (this.deck.length === 0) {
        this.pending = null;
        // ★ 修正：channel.sendをやめてreplyTextで返す
        const win = this.checkWinner();
        if (win) {
          this.state = "GAME_END";
          return {
            end: true,
            message: "ゲーム終了",
            winners: win.winners
          };
        }

        const next = this.nextTurn();
        return {
          replyText: "山札がないため不発",
          followUp: next
        };
      }

      const draw = this.deck.pop();
      target.hand.push(draw);

      // 対象にだけ2枚見せる
      const targetUser = await client.users.fetch(target.id);
      shuffle(target.hand);
      await targetUser.send(
        `疫病でカードを引きました\nAは ${cardText(target.hand[0])}\nBは ${cardText(target.hand[1])}`
      );

      this.pending.target = target.id;
      this.state = "WAIT_CHOOSE";

      return "捨てさせる番号を選択: \`/choose A,B\`";
    }

    // ===== 貴族 =====
    if (this.pending.type === "duel") {

      const me = this.players.find(p => p.id === userId);

      // 守護チェック
      if (target.protected) {
        this.pending = null;

        const win = this.checkWinner();
        if (win) {
          this.state = "GAME_END";
          return {
            end: true,
            message: "ゲーム終了",
            winners: win.winners
          };
        }

        const next = this.nextTurn();

        return {
          replyText: "しかし乙女の加護で防がれた！",
          followUp: next
        };
      }

      const sixCount = this.discard.filter(c => c === 6).length;

      const myCard = me.hand[0];
      const targetCard = target.hand[0];

      const meUser = await client.users.fetch(me.id);
      const targetUser = await client.users.fetch(target.id);

      // =========================
      // 1枚目 → 対面（見るだけ）
      // =========================
      if (sixCount === 1) {

        const meText = `👀対面！ ${target.name} のカードは ${cardText(targetCard)}`;
        const targetText = `👀対面！ ${me.name} のカードは ${cardText(myCard)}`;

        await meUser.send(meText).catch(() => { });
        await targetUser.send(targetText).catch(() => { });

        this.setPrivateLog(me.id, meText);
        this.setPrivateLog(target.id, targetText);

        this.pending = null;

        const win = this.checkWinner();
        if (win) {
          this.state = "GAME_END";
          return {
            end: true,
            message: "ゲーム終了",
            winners: win.winners
          };
        }

        const next = this.nextTurn();
        // channel.sendをやめてreplyText+followUpで返す
        return {
          replyText: `${me.name} と ${target.name} は対面した`,
          followUp: next
        };
      }

      // =========================
      // 2枚目以降 → 決闘
      // =========================

      const meText = `⚔️決闘！ ${target.name} のカードは ${cardText(targetCard)}`;
      const targetText = `⚔️決闘！ ${me.name} のカードは ${cardText(myCard)}`;

      await meUser.send(meText).catch(() => { });
      await targetUser.send(targetText).catch(() => { });

      this.setPrivateLog(me.id, meText);
      this.setPrivateLog(target.id, targetText);

      let resultText = "";

      if (myCard < targetCard) {
        me.alive = false;
        resultText = `${me.name} は決闘に敗北し脱落！`;
      } else if (myCard > targetCard) {
        target.alive = false;
        resultText = `${target.name} は決闘に敗北し脱落！`;
      } else {
        me.alive = false;
        target.alive = false;
        resultText = "⚔️決闘は引き分け！両者脱落！";
      }

      this.pending = null;

      const win = this.checkWinner();
      if (win) {
        this.state = "GAME_END";
        return {
          end: true,
          message: "ゲーム終了",
          winners: win.winners
        };
      }

      const next = this.nextTurn();

      return {
        replyText: resultText,
        followUp: next
      };
    }

    // ===== 精霊 =====
    if (this.pending.type === "spirit") {

      const me = this.players.find(p => p.id === userId);

      // 守護チェック
      if (target.protected) {
        this.pending = null;

        const win = this.checkWinner();
        if (win) {
          this.state = "GAME_END";
          return {
            end: true,
            message: "ゲーム終了",
            winners: win.winners
          };
        }

        const next = this.nextTurn();

        return {
          replyText: "しかし乙女の加護で防がれた！",
          followUp: next
        };
      }

      // 交換
      const temp = me.hand[0];
      me.hand[0] = target.hand[0];
      target.hand[0] = temp;

      // DM更新
      const meUser = await client.users.fetch(me.id);
      await meUser.send(`精霊を使って手札を交換しました\nあなたの現在の手札は ${cardText(me.hand[0])}`);

      const targetUser = await client.users.fetch(target.id);
      await targetUser.send(`精霊によって手札が交換されました\nあなたの現在の手札は ${cardText(target.hand[0])}`);

      this.pending = null;

      const win = this.checkWinner();
      if (win) {
        this.state = "GAME_END";
        return {
          end: true,
          message: "ゲーム終了",
          winners: win.winners
        };
      }

      const next = this.nextTurn();

      return {
        replyText: `${me.name} と ${target.name} は手札を交換した`,
        followUp: next
      };
    }

    // ===== 皇帝 =====
    if (this.pending.type === "emperor") {

      const me = this.players.find(p => p.id === userId);

      // 守護チェック
      if (target.protected) {
        this.pending = null;

        const win = this.checkWinner();
        if (win) {
          this.state = "GAME_END";
          return {
            end: true,
            message: "ゲーム終了",
            winners: win.winners
          };
        }

        const next = this.nextTurn();

        return {
          replyText: "しかし乙女の加護で防がれた！",
          followUp: next
        };
      }

      if (this.deck.length === 0) {
        this.pending = null;
        // ★ 修正：channel.sendをやめてreplyTextで返す
        const win = this.checkWinner();
        if (win) {
          this.state = "GAME_END";
          return {
            end: true,
            message: "ゲーム終了",
            winners: win.winners
          };
        }

        const next = this.nextTurn();
        return {
          replyText: "山札がないため不発",
          followUp: next
        };
      }

      // ドロー
      const draw = this.deck.pop();
      target.hand.push(draw);

      // 全体公開
      shuffle(target.hand);

      this.pending.target = target.id;
      this.state = "WAIT_CHOOSE";

      return {
        replyText:
          `--------------------\n⚖️公開処刑⚖️\n${target.name} の手札\nAは ${cardText(target.hand[0])}\nBは ${cardText(target.hand[1])}`,
        followUp: "捨てさせる番号を選択: `/choose A,B`"
      };
    }

  }

  async guessNumber(client, userId, number) {
    if (this.state !== "WAIT_GUESS") return "今は宣言できません";
    if (this.pending.from !== userId) return "あなたは宣言できません";

    const target = this.players.find(p => p.id === this.pending.target);
    const card = target.hand[0];

    let resultText = "";

    if (card === number) {
      resultText = "当たり！";
      if (target.protected) {
        resultText += "しかし乙女の加護で防がれた！";
      }
      else if (card === 10) {

        resultText += "しかしカードは英雄だったため転生した！";

        const temp = target.hand[0];
        target.hand[0] = this.reincarnationCard;
        this.reincarnationCard = temp;

        // 🔥 場札に英雄追加
        target.field.push(10);

        // 🔥 DM通知
        try {
          const user = await client.users.fetch(target.id);
          await user.send(
            `英雄が転生しました\nあなたの新しい手札は ${cardText(target.hand[0])}`
          );
        } catch { }

      }
      else {
        target.alive = false;
        resultText = `\n${target.name} は脱落！`;
      }
    }
    else {
      resultText = "外れ！";
    }

    this.pending = null;

    const win = this.checkWinner();
    if (win) {
      this.state = "GAME_END";
      return {
        end: true,
        message: "ゲーム終了",
        winners: win.winners
      };
    }

    const next = this.nextTurn();

    return {
      replyText: resultText,
      followUp: next
    };
  }

  alivePlayers() {
    return this.players.filter(p => p.alive);
  }

  showField() {

    let text = "";

    // ★ 山札枚数表示
    text += `【山札残り】${this.deck.length}枚\n\n`;

    for (const p of this.players) {
      const list = p.field.length
        ? p.field.map(cardText).join(", ")
        : "-";

      text += `【${p.name}の場札】 ${list}\n`;
    }

    return text;
  }

  async chooseCard(client, userId, choice) {

    if (this.pending?.type === "sage_draw" && this.pending.from !== userId)
      return "あなたは選べません";

    if (!this.pending) return "今は選択できません";

    // ===== 賢者ドロー選択 =====
    if (this.pending.type === "sage_draw") {

      const player = this.players.find(p => p.id === userId);
      const choices = this.pending.choices;

      if (choice < 1 || choice > choices.length)
        return "その番号は選べません";

      const selected = choices.splice(choice - 1, 1)[0];

      player.hand.push(selected);

      // 残りを戻す
      this.deck.push(...choices);
      shuffle(this.deck);

      const user = await client.users.fetch(player.id);
      await user.send(
        `選択したカードは ${cardText(selected)}\nあなたの手札は\n${player.hand.map((c, i) => `${indexToSlot(i + 1)}: ${cardText(c)}`).join("\n")}`
      ).catch(() => { });

      this.pending = null;
      this.state = "WAIT_PLAY";

      return `${player.name} はカードを選んだ。 \`/play A,B\``;
    }

    if (this.state !== "WAIT_CHOOSE") return "今は選べません";
    if (this.pending.from !== userId) return "あなたは選べません";
    if (choice !== 1 && choice !== 2) return "A または B を指定";

    const target = this.players.find(p => p.id === this.pending.target);
    const discarded = target.hand.splice(choice - 1, 1)[0];
    target.field.push(discarded);
    this.discard.push(discarded);

    let message = `${target.name} の ${cardText(discarded)} のカードが捨てられた`;

    // 英雄処理
    if (discarded === 10) {

      if (this.pending.type === "emperor") {

        message += "\n英雄は処刑され転生できない！";

        if (target.hand.length > 0) {
          const remain = target.hand.pop();
          target.field.push(remain);
          this.discard.push(remain);

          message += `\n${target.name} の ${cardText(remain)} は道連れにされた`;
        }

        target.hand = [];
      }

      else {

        // 残ったカード（道連れ）
        const sacrifice = target.hand.pop();

        // 道連れカードを場札へ
        target.field.push(sacrifice);
        this.discard.push(sacrifice);

        // 英雄転生
        target.hand.push(this.reincarnationCard);
        this.reincarnationCard = sacrifice;

        // チャンネル表示
        message += `が、英雄は転生した`;
        message += `\n${target.name} の ${cardText(sacrifice)} は道連れにされた`;

        // DM通知
        try {
          const user = await client.users.fetch(target.id);

          await user.send(
            `英雄が転生しました\n` +
            `道連れになったカードは ${cardText(sacrifice)}\n` +
            `あなたの新しい手札は ${cardText(target.hand[0])}`
          );

        } catch { }

      }
    }

    // 脱落処理
    if (target.hand.length === 0) {
      target.alive = false;
      message += `\n${target.name} は脱落！`;
    }

    this.pending = null;

    const win = this.checkWinner();
    if (win) {
      this.state = "GAME_END";
      return {
        end: true,
        message: "ゲーム終了",
        winners: win.winners
      };
    }

    const next = this.nextTurn();

    return {
      replyText: message,
      followUp: next
    };
  }

  async showResult(winnerIds = []) {

    let title = "## 🏆ゲーム終了🏆";

    if (winnerIds.length === 1) {

      const winner = this.players.find(p => p.id === winnerIds[0]);

      if (winner) {
        title = `## 🏆${winner.name}の勝利🏆`;
      }

    } else if (winnerIds.length >= 2) {

      const names = this.players
        .filter(p => winnerIds.includes(p.id))
        .map(p => p.name);

      title = `## 🏆引き分け (${names.join(" / ")})🏆`;
    }

    let text = `${title}\n`;

    for (const p of this.players) {

      if (!p.alive && p.hand.length === 0) {
        text += `【${p.name} の手札】脱落済\n`;
      } else {
        text += `【${p.name} の手札】${cardText(p.hand[0])}\n`;
      }
    }

    return text;
  }

  setPrivateLog(userId, text) {
    this.privateLogs.set(userId, text);
  }

  getPrivateLog(userId) {
    return this.privateLogs.get(userId);
  }
}

module.exports = { XenoGame, slotToIndex, indexToSlot };
