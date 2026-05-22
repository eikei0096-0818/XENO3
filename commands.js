const { XenoGame, slotToIndex, indexToSlot } = require("./game");
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags
} = require("discord.js");
const games = new Map();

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

function getGame(channelId) {
  return games.get(channelId);
}

// ============================
// 🔥 スラッシュコマンド定義
// ============================

const commands = [

  {
    name: "ping",
    description: "動作確認"
  },

  {
    name: "xeno",
    description: "XENOゲーム管理",
    options: [
      {
        name: "create",
        description: "部屋を作成",
        type: 1
      },
      {
        name: "join",
        description: "部屋に参加",
        type: 1
      },
      {
        name: "start",
        description: "ゲームを開始",
        type: 1
      },
      {
        name: "abort",
        description: "ゲームを中断",
        type: 1
      },
      {
        name: "leave",
        description: "ゲームから退出(開始前のみ)",
        type: 1
      }
    ]
  },

  {
    name: "play",
    description: "カードを出す",
    options: [
      {
        name: "slot",
        description: "A or B",
        type: 3,
        required: true
      }
    ]
  },

  {
    name: "target",
    description: "対象を選ぶ",
    options: [
      {
        name: "player",
        description: "対象プレイヤー",
        type: 6,
        required: true
      }
    ]
  },

  {
    name: "guess",
    description: "数字を宣言",
    options: [
      {
        name: "number",
        description: "宣言する数字",
        type: 4,
        required: true
      }
    ]
  },

  {
    name: "choose",
    description: "番号を選ぶ",
    options: [
      {
        name: "slot",
        description: "A or B",
        type: 3,
        required: true
      }
    ]
  },

  {
    name: "deck",
    description: "自分の手札を確認"
  },

  {
    name: "lastdm",
    description: "手札以外の最新の個人DMを表示"
  }

];

// ============================
// 🔥 Interaction処理
// ============================

async function handleInteraction(client, interaction) {

  try {
    if (interaction.isButton()) {

      const game = getGame(interaction.channel.id);

      if (!game) {
        await interaction.followUp({
          content: "ゲームがありません",
          flags: MessageFlags.Ephemeral
        });
        return;
      }

      // 参加ボタン
      if (interaction.customId === "join") {
        await interaction.deferUpdate();

        const result = game.addPlayer(interaction.user);

        if (result && typeof result === "object" && result.error) {
          await interaction.followUp({
            content: result.error,
            flags: MessageFlags.Ephemeral
          });
          return;
        }

        // ★ 追加：参加メッセージを送信
        if (typeof result === "string") {
          await interaction.channel.send(result);
        }

        // 上限チェック
        if (game.players.length >= game.maxPlayers) {
          const disabledRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId("join")
              .setLabel("参加")
              .setStyle(ButtonStyle.Primary)
              .setDisabled(true),

            new ButtonBuilder()
              .setCustomId("start")
              .setLabel("開始")
              .setStyle(ButtonStyle.Success)
          );

          await interaction.message.edit({
            components: [disabledRow]
          });
        }

        return;
      }

      // 開始ボタン
      if (interaction.customId === "start") {

        await interaction.deferUpdate(); // ★ これを最初に入れる

        if (interaction.user.id !== game.hostId) {
          await interaction.followUp({
            content: "部屋の作成者のみ開始できます",
            flags: MessageFlags.Ephemeral
          });
          return;
        }

        if (game.started) {
          await interaction.followUp({
            content: "すでにゲームは開始されています",
            flags: MessageFlags.Ephemeral
          });
          return;
        }

        const result = await game.start(client);

        if (result && typeof result === "object" && result.error) {
          await interaction.followUp({
            content: result.error,
            flags: MessageFlags.Ephemeral
          });
          return;
        }

        const disabledRow = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId("join")
            .setLabel("参加")
            .setStyle(ButtonStyle.Primary)
            .setDisabled(true),

          new ButtonBuilder()
            .setCustomId("start")
            .setLabel("開始")
            .setStyle(ButtonStyle.Success)
            .setDisabled(true)
        );

        await interaction.message.edit({
          components: [disabledRow]
        });

        return;
      }

      // ドローボタン
      if (interaction.customId === "draw") {

        await interaction.deferUpdate();

        // 古いドローボタン防止
        if (interaction.message.id !== game.drawMessageId) {
          return;
        }

        const result = await game.draw(client, interaction.user.id);

        if (result && result.error) {
          await interaction.followUp({
            content: result.error,
            flags: MessageFlags.Ephemeral
          });
          return;
        }

        // ドロー成功
        if (typeof result === "object" && result.text) {

          const msg = await interaction.channel.send({
            content: result.text,
            components: result.components ?? []
          });

          game.drawMessageId = msg.id;

          // 成功した時だけ無効化
          const disabledRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId("draw")
              .setLabel("ドロー")
              .setStyle(ButtonStyle.Primary)
              .setDisabled(true)
          );

          await interaction.message.edit({
            components: [disabledRow]
          });

        }

        return;
      }

      return;
    }

    const { commandName } = interaction;
    const channelId = interaction.channel.id;

    if (
      commandName === "play" ||
      commandName === "target" ||
      commandName === "guess" ||
      commandName === "choose"
    ) {
      await interaction.deferReply();
    }

    let game = getGame(channelId);
    let result = null;

    // ===== ping =====
    if (commandName === "ping") {
      const latency = Math.round(client.ws.ping);
      return interaction.reply({
        content: `Pong! API: ${latency}ms`,
        flags: MessageFlags.Ephemeral
      });
    }

    // ===== xeno =====
    if (commandName === "xeno") {

      const sub = interaction.options.getSubcommand();

      if (sub === "create") {
        if (game) return interaction.reply({ content: "すでに部屋があります", flags: MessageFlags.Ephemeral });

        game = new XenoGame(
          interaction.channel,
          interaction.user.id,
          () => {
            games.delete(channelId);
          }
        );
        games.set(channelId, game);
        game.addPlayer(interaction.user);

        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId("join")
            .setLabel("参加")
            .setStyle(ButtonStyle.Primary),

          new ButtonBuilder()
            .setCustomId("start")
            .setLabel("開始")
            .setStyle(ButtonStyle.Success)
        );

        game.timer = setTimeout(() => {

          const g = games.get(channelId);
          if (!g) return;

          if (!g.started) {
            if (game.timer) clearTimeout(game.timer);
            games.delete(channelId);
            interaction.channel.send("⏱️ 部屋が15分放置されたため削除されました");
          }

        }, 15 * 60 * 1000);

        return interaction.reply({
          content: `${interaction.user.username} によってXENOの部屋が作成されました`,
          components: [row]
        });
      }

      if (!game)
        return interaction.reply({ content: "先に \`/xeno create\`", flags: MessageFlags.Ephemeral });

      // 🔥 ここから権限制御
      if (sub === "start" || sub === "abort") {

        const isAdmin = interaction.member.permissions.has("Administrator");

        const isParticipant = game.players.some(
          p => p.id === interaction.user.id
        );

        if (!isAdmin && !isParticipant) {
          return interaction.reply({
            content: "あなたにはこの操作を行う権限がありません",
            flags: MessageFlags.Ephemeral
          });
        }
      }

      if (sub === "join")
        result = game.addPlayer(interaction.user);

      if (sub === "start" && interaction.user.id !== game.hostId) {
        return interaction.reply({
          content: "部屋の作成者のみ開始できます",
          flags: MessageFlags.Ephemeral
        });
      }

      if (sub === "start")
        result = await game.start(client);

      if (sub === "abort") {
        if (game.timer) clearTimeout(game.timer);
        games.delete(channelId);
        return interaction.reply("ゲームを中断しました");
      }

      if (sub === "leave") {

        if (!game)
          return interaction.reply({
            content: "ゲームがありません",
            flags: MessageFlags.Ephemeral
          });

        if (game.started)
          return interaction.reply({
            content: "ゲーム開始後は退出できません",
            flags: MessageFlags.Ephemeral
          });

        const index = game.players.findIndex(p => p.id === interaction.user.id);

        if (index === -1)
          return interaction.reply({
            content: "あなたは参加していません",
            flags: MessageFlags.Ephemeral
          });

        const name = game.players[index].name;
        game.players.splice(index, 1);

        // 参加者0なら部屋削除
        if (game.players.length === 0) {

          games.delete(interaction.channel.id);

          return interaction.reply(`${name} がゲームから退出しました\n参加者がいなくなったため部屋は削除されました`);
        }

        // ホストが抜けた場合
        if (interaction.user.id === game.hostId) {

          game.hostId = game.players[0].id;

          await interaction.channel.send(
            `新しいホストは ${game.players[0].name} です`
          );
        }

        return interaction.reply(`${name} がゲームから退出しました`);
      }

    }

    // ===== play =====
    if (commandName === "play") {
      if (!game) return interaction.editReply({ content: "ゲームがありません", flags: MessageFlags.Ephemeral });

      const raw = interaction.options.getString("slot");
      const index = slotToIndex(raw);

      if (index === null) return interaction.editReply({ content: "AまたはBを指定", flags: MessageFlags.Ephemeral });

      result = await game.play(client, interaction.user.id, index);
    }

    // ===== target =====
    if (commandName === "target") {
      if (!game) return interaction.editReply({ content: "ゲームがありません", flags: MessageFlags.Ephemeral });

      const user = interaction.options.getUser("player");
      result = await game.selectTarget(client, interaction.user.id, user.id);
    }

    // ===== guess =====
    if (commandName === "guess") {
      if (!game) return interaction.editReply({ content: "ゲームがありません", flags: MessageFlags.Ephemeral });

      const num = interaction.options.getInteger("number");
      result = await game.guessNumber(client, interaction.user.id, num);
    }

    // ===== choose =====
    if (commandName === "choose") {
      if (!game) return interaction.editReply({ content: "ゲームがありません", flags: MessageFlags.Ephemeral });

      const raw = interaction.options.getString("slot");
      const num = slotToIndex(raw);

      if (num === null)
        return interaction.editReply({ content: "AまたはBを指定", flags: MessageFlags.Ephemeral });

      result = await game.chooseCard(client, interaction.user.id, num);
    }

    // ===== deck =====
    if (commandName === "deck") {

      if (!game)
        return interaction.reply("ゲームがありません");

      const player = game.players.find(p => p.id === interaction.user.id);

      if (!player)
        return interaction.reply("あなたは参加していません");

      if (!player.alive)
        return interaction.reply("あなたは脱落しています");

      return interaction.reply({
        content:
          "あなたの手札\n" +
          player.hand
            .map((c, i) => `${indexToSlot(i + 1)}は ${cardText(c)}`)
            .join("\n"),
        flags: MessageFlags.Ephemeral
      });
    }

    // ===== lastdm =====
    if (commandName === "lastdm") {

      if (!game)
        return interaction.reply("ゲームがありません");

      const log = game.getPrivateLog(interaction.user.id);

      if (!log)
        return interaction.reply({
          content: "表示できる個人DMはありません",
          flags: MessageFlags.Ephemeral
        });

      return interaction.reply({
        content: log,
        flags: MessageFlags.Ephemeral
      });
    }

    // ===== 共通処理 =====
    if (result !== null && result !== undefined) {

      // エラー（ephemeral）
      if (result && typeof result === "object" && result.error) {
        return interaction.editReply({
          content: result.error,
        });
      }

      // ゲーム終了
      if (typeof result === "object" && result.end) {

        if (!interaction.replied) {
          await interaction.editReply(result.message ?? "ゲーム終了");
        } else {
          await interaction.followUp(result.message);
        }

        const resultText = await game.showResult(result.winners ?? []);
        await interaction.channel.send(resultText);

        if (game.timer) clearTimeout(game.timer);
        games.delete(channelId);

        game.privateLogs.clear();

        return;
      }

      // 通常 replyText
      if (typeof result === "object" && "replyText" in result) {

        if (!interaction.replied) {
          await interaction.editReply(result.replyText);
        } else {
          await interaction.followUp(result.replyText);
        }

        if (result.followUp) {

          if (typeof result.followUp === "string") {
            await interaction.channel.send(result.followUp);
          }

          if (typeof result.followUp === "object" && result.followUp.text) {

            const msg = await interaction.channel.send({
              content: result.followUp.text,
              components: result.followUp.components ?? []
            });

            if (result.followUp.components) {
              game.drawMessageId = msg.id;
            }
          }

        }

        return;
      }

      // 文字列
      if (!interaction.replied) {
        return interaction.editReply(result);
      } else {
        return interaction.followUp(result);
      }
    }
  } catch (err) {
    console.error("🔥 Interaction Error FULL:");
    console.error(err);
    console.error(err.stack);

    try {
      if (interaction.deferred) {
        await interaction.editReply("内部エラーが発生しました");
      } else if (!interaction.replied) {
        await interaction.reply({
          content: "内部エラーが発生しました",
          flags: MessageFlags.Ephemeral
        });
      }
    } catch (e) {
      console.error("🔥 Error while replying:");
      console.error(e);
    }
  }
}

module.exports = { handleInteraction, commands };