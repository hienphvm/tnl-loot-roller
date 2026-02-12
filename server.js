require('dotenv').config();
const express = require("express");
const multer = require("multer");
const Tesseract = require("tesseract.js");
const path = require('path');
const fs = require("fs");

const { Client, GatewayIntentBits, Partials, EmbedBuilder } = require('discord.js');

const app = express();

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const upload = multer({ dest: "uploads/" });

// Discord bot setup
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMessageReactions
    ],
    partials: [Partials.Message, Partials.Reaction, Partials.User]
});

client.once('ready', () => console.log(`Logged in as ${client.user.tag}`));
client.login(process.env.DISCORD_TOKEN);

const CHANNEL_ID = 'CHANNEL_ID_HERE'; // Replace with your channel ID

function parseOCRText(text) {
    const lines = text.split("\n").map(l => l.trim()).filter(l => l);
    let itemName = lines[0].replace(/^=*\s*\w*/, "");
    let acquisitionDate = "";
    let acquirer = "";
    let source = "";

    lines.forEach(line => {
        if (line.startsWith("Acquisition Date |")) acquisitionDate = line.split("|")[1]?.trim() || "";
        else if (line.startsWith("Acquirer |")) acquirer = line.split("|")[1]?.trim() || "";
        else if (line.startsWith("Acquired from: |")) source = line.split("|")[1]?.trim() || "";
    });

    return { itemName, acquisitionDate, acquirer, source };
}

// Upload endpoint
app.post("/upload", upload.single("image"), async (req, res) => {
    try {
        const imagePath = req.file.path;
        const trait = req.body.trait || "Unknown";

        const rollStart = new Date();
        const rollEnd = new Date(rollStart.getTime() + 60 * 1000); // 1 minute roll for testing

        const result = await Tesseract.recognize(imagePath, "eng");
        const text = result.data.text;
        // Delete the uploaded image after OCR
        fs.unlink(imagePath, (err) => {
            if (err) {
                console.error("Failed to delete image:", err);
            } else {
                console.log("Deleted image:", imagePath);
            }
        });
        
        const item = parseOCRText(text);
        item.trait = trait;

        console.log("Extracted Item:", item);

        const channel = await client.channels.fetch(CHANNEL_ID);

        // Initial embed
        const embed = new EmbedBuilder()
            .setTitle(`${item.itemName}`)
            .addFields(
                { name: 'Status', value: ':hourglass_flowing_sand: Open', inline: false },
                { name: 'Trait', value: item.trait, inline: false },
                { name: 'Acquired From', 
                  value: `${item.source || 'Unknown'}`, inline: true },
                { name: 'Acquirer', 
                  value: `${item.acquirer || 'Unknown'}`, inline: true },
                { name: 'Acquisition Date', 
                  value: `${item.acquisitionDate || 'Unknown'}`, inline: true },
                { name: 'Start Date & Time', 
                  value: `:calendar_spiral: ${rollStart.toLocaleString()}`, inline: true},
                { name: 'End Date & Time', 
                  value: `:calendar_spiral: ${rollEnd.toLocaleString()}`, inline: true},
                { name: 'React below to roll', value: '❤️ Need   🎲 Greed', inline: false },
                { name: 'Winner', value: ':hourglass_flowing_sand: Pending', inline: false }
            )
            .setTimestamp();

        const msg = await channel.send({ embeds: [embed] });

        // Add reactions
        await msg.react('❤️'); // Need
        await msg.react('🎲'); // Greed

        // Thread for rolls
        const thread = await msg.startThread({
            name: `${item.itemName} Roll`,
            autoArchiveDuration: 60,
        });

        const participants = { need: {}, greed: {} };

        const filter = (reaction, user) =>
            ['❤️', '🎲'].includes(reaction.emoji.name) && !user.bot;

        const collector = msg.createReactionCollector({ filter, time: 60000 });

        collector.on('collect', async (reaction, user) => {
            if (participants.need[user.id] || participants.greed[user.id]) {
                await reaction.users.remove(user.id); // removes their reaction
                return;
            }

            let roll = Math.floor(Math.random() * 100) + 1;

            if (reaction.emoji.name === '❤️') {
                if (!participants.need[user.id]) {
                    participants.need[user.id] = roll;
                    await thread.send(`<@${user.id}> rolled **Need** ❤️ (${roll})`);
                }
            } else if (reaction.emoji.name === '🎲') {
                if (!participants.greed[user.id]) {
                    participants.greed[user.id] = roll;
                    await thread.send(`<@${user.id}> rolled **Greed** 🎲 (${roll})`);
                }
            }
        });

        collector.on('end', async () => {
            let winnerId, winningRoll, winnerType;

            if (Object.keys(participants.need).length > 0) {
                [winnerId, winningRoll] = Object.entries(participants.need)
                    .reduce((a, b) => a[1] > b[1] ? a : b);
                winnerType = 'Need';
            } else if (Object.keys(participants.greed).length > 0) {
                [winnerId, winningRoll] = Object.entries(participants.greed)
                    .reduce((a, b) => a[1] > b[1] ? a : b);
                winnerType = 'Greed';
            }

            // Final embed
            const finalEmbed = EmbedBuilder.from(embed)
                .setFields(
                    { name: 'Status', value: ':x: Closed', inline: false },
                    { name: 'Trait', value: item.trait, inline: false },
                    { name: 'Acquired From', 
                        value: `${item.source || 'Unknown'}`, inline: true },
                    { name: 'Acquirer', 
                        value: `${item.acquirer || 'Unknown'}`, inline: true },
                    { name: 'Acquisition Date', 
                        value: `${item.acquisitionDate || 'Unknown'}`, inline: true },
                    { name: 'Start Date & Time', 
                        value: `:calendar_spiral: ${rollStart.toLocaleString()}`, inline: true},
                    { name: 'End Date & Time', 
                        value: `:calendar_spiral: ${rollEnd.toLocaleString()}`, inline: true},
                    { name: 'Winner', value: winnerId ? `🏆 <@${winnerId}> (${winnerType === 'Need' ? '❤️' : '🎲'} ${winningRoll})` : ':x: No rolls', inline: false }

                )
                .setTimestamp();

            await msg.edit({ embeds: [finalEmbed] });

            if (winnerId) await thread.send(`🏆 The winner is <@${winnerId}> (${winnerType} ${winningRoll})!`);
        });

        res.json({ success: true, item });

    } catch (err) {
        console.error("Error during OCR or Discord posting:", err);
        res.status(500).json({ error: "Failed to post item" });
    }
});

app.listen(5000, () => console.log("Server running on port 5000"));
