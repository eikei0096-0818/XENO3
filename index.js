require("dotenv").config();
const { Client, GatewayIntentBits, REST, Routes } = require("discord.js");
const { handleInteraction, commands } = require("./commands");

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds
  ]
});

client.once("clientReady", async () => {
  console.log(`Logged in as ${client.user.tag}`);

  // ===== スラッシュコマンド登録 =====
  const rest = new REST({ version: "10" }).setToken(process.env.TOKEN);

  await rest.put(
    Routes.applicationCommands(client.user.id),
    { body: commands }
  );

  console.log("Slash commands registered.");
});

// Interaction受付
client.on("interactionCreate", async interaction => {
  if (!interaction.isChatInputCommand() && !interaction.isButton()) return;
  await handleInteraction(client, interaction);
});

client.login(process.env.TOKEN);