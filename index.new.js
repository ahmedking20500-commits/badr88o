const fs = require('fs');
const path = require('path');
const {
    Client,
    GatewayIntentBits,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    Events,
    ChannelType,
    PermissionsBitField,
    EmbedBuilder,
    AttachmentBuilder
} = require('discord.js');
const config = require('./config.json');

const PANEL_COLOR = 0xD4AF37;
const PANEL_IMAGE_CANDIDATES = ['badr.png', 'image.png', 'image.jpg', 'image.jpeg'];
const ticketTypes = {
    ticket_admin: {
        roleId: config.adminRoleId,
        slug: 'admin',
        title: 'تكت الإدارة',
        emoji: '🛡️',
        color: 0x5865F2
    },
    ticket_team: {
        roleId: config.teamRoleId,
        slug: 'team',
        title: 'تكت الفريق',
        emoji: '🎯',
        color: 0x57F287
    }
};

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent
    ]
});

function getDisplayName(user) {
    return user.globalName || user.username;
}

function normalizeChannelName(value) {
    return value
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 20) || 'member';
}

function getPanelAttachment() {
    for (const fileName of PANEL_IMAGE_CANDIDATES) {
        const filePath = path.join(__dirname, fileName);

        if (fs.existsSync(filePath)) {
            return new AttachmentBuilder(filePath, { name: fileName });
        }
    }

    return null;
}

function buildTicketButtons() {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('ticket_admin')
            .setLabel('فتح تكت الإدارة')
            .setEmoji('🛡️')
            .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
            .setCustomId('ticket_team')
            .setLabel('فتح تكت الفريق')
            .setEmoji('🎯')
            .setStyle(ButtonStyle.Success)
    );
}

function buildPanelPayload() {
    const attachment = getPanelAttachment();
    const embed = new EmbedBuilder()
        .setColor(PANEL_COLOR)
        .setTitle('نظام التذاكر')
        .setDescription([
            'مرحبًا بك في لوحة الدعم الخاصة بالسيرفر.',
            'اختر نوع التذكرة المناسب من الأزرار بالأسفل وسيتم إنشاء قناة خاصة بك مباشرة.'
        ].join('\n\n'))
        .addFields(
            {
                name: '🛡️ تكت الإدارة',
                value: 'للمشاكل الإدارية أو المراجعات أو أي طلب يحتاج تدخل الإدارة.',
                inline: true
            },
            {
                name: '🎯 تكت الفريق',
                value: 'للاستفسارات العامة أو طلب المساعدة من فريق العمل.',
                inline: true
            }
        )
        .setFooter({ text: 'الرجاء فتح تذكرة واحدة فقط لكل قسم حتى يتم خدمتك بشكل أسرع.' })
        .setTimestamp();

    const botAvatar = client.user?.displayAvatarURL({ size: 512 });
    if (botAvatar) {
        embed.setThumbnail(botAvatar);
    }

    if (attachment) {
        embed.setImage(`attachment://${attachment.name}`);
    }

    return {
        embeds: [embed],
        components: [buildTicketButtons()],
        files: attachment ? [attachment] : []
    };
}

function findExistingTicket(guild, userId, ticketType) {
    return guild.channels.cache.find(channel =>
        channel.type === ChannelType.GuildText &&
        typeof channel.topic === 'string' &&
        channel.topic.includes(`ticket-owner:${userId}`) &&
        channel.topic.includes(`ticket-type:${ticketType}`)
    );
}

function buildCloseButton() {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('close_ticket')
            .setLabel('إغلاق التذكرة')
            .setEmoji('🔒')
            .setStyle(ButtonStyle.Danger)
    );
}

client.once(Events.ClientReady, readyClient => {
    console.log(`Ready! Logged in as ${readyClient.user.tag}`);
});

client.on(Events.MessageCreate, async message => {
    if (message.author.bot || message.content !== '!badr') {
        return;
    }

    if (!message.member.permissions.has(PermissionsBitField.Flags.Administrator)) {
        await message.reply('ليس لديك صلاحية لاستخدام هذا الأمر.');
        return;
    }

    await message.channel.send(buildPanelPayload());
    await message.delete().catch(() => { });
});

client.on(Events.InteractionCreate, async interaction => {
    if (!interaction.isButton()) {
        return;
    }

    const { customId, guild, user } = interaction;

    if (customId === 'ticket_admin' || customId === 'ticket_team') {
        const ticketType = ticketTypes[customId];

        if (!ticketType || !ticketType.roleId) {
            await interaction.reply({
                content: 'إعدادات هذا النوع من التذاكر غير مكتملة. تأكد من ضبط الرتبة داخل ملف الإعدادات.',
                ephemeral: true
            });
            return;
        }

        const existingTicket = findExistingTicket(guild, user.id, customId);

        if (existingTicket) {
            await interaction.reply({
                content: `لديك تذكرة مفتوحة بالفعل هنا: <#${existingTicket.id}>`,
                ephemeral: true
            });
            return;
        }

        const safeUserName = normalizeChannelName(getDisplayName(user));
        const channelName = `${ticketType.slug}-${safeUserName}`;

        try {
            const channel = await guild.channels.create({
                name: channelName,
                type: ChannelType.GuildText,
                parent: config.categoryId || null,
                topic: `ticket-owner:${user.id} | ticket-type:${customId}`,
                permissionOverwrites: [
                    {
                        id: guild.id,
                        deny: [PermissionsBitField.Flags.ViewChannel]
                    },
                    {
                        id: user.id,
                        allow: [
                            PermissionsBitField.Flags.ViewChannel,
                            PermissionsBitField.Flags.SendMessages,
                            PermissionsBitField.Flags.ReadMessageHistory,
                            PermissionsBitField.Flags.AttachFiles
                        ]
                    },
                    {
                        id: ticketType.roleId,
                        allow: [
                            PermissionsBitField.Flags.ViewChannel,
                            PermissionsBitField.Flags.SendMessages,
                            PermissionsBitField.Flags.ReadMessageHistory,
                            PermissionsBitField.Flags.AttachFiles
                        ]
                    },
                    {
                        id: client.user.id,
                        allow: [
                            PermissionsBitField.Flags.ViewChannel,
                            PermissionsBitField.Flags.SendMessages,
                            PermissionsBitField.Flags.ReadMessageHistory,
                            PermissionsBitField.Flags.ManageChannels
                        ]
                    }
                ]
            });

            const ticketEmbed = new EmbedBuilder()
                .setColor(ticketType.color)
                .setTitle(`${ticketType.emoji} ${ticketType.title}`)
                .setDescription([
                    `أهلاً بك <@${user.id}>، تم فتح تذكرتك بنجاح.`,
                    `سيقوم <@&${ticketType.roleId}> بمراجعة طلبك والرد عليك في أقرب وقت ممكن.`
                ].join('\n\n'))
                .addFields(
                    {
                        name: 'ماذا تكتب داخل التذكرة؟',
                        value: 'اشرح مشكلتك أو طلبك بشكل واضح، وأرسل أي صور أو معلومات تساعد الفريق على خدمتك بسرعة.'
                    },
                    {
                        name: 'إغلاق التذكرة',
                        value: 'عند انتهاء المشكلة اضغط على زر الإغلاق الموجود بالأسفل.'
                    }
                )
                .setFooter({ text: `معرف المستخدم: ${user.id}` })
                .setTimestamp();

            await channel.send({
                content: `<@${user.id}> <@&${ticketType.roleId}>`,
                embeds: [ticketEmbed],
                components: [buildCloseButton()],
                allowedMentions: {
                    users: [user.id],
                    roles: [ticketType.roleId]
                }
            });

            await interaction.reply({
                content: `تم فتح التذكرة بنجاح: <#${channel.id}>`,
                ephemeral: true
            });
        } catch (error) {
            console.error('Error creating ticket:', error);
            await interaction.reply({
                content: 'حدث خطأ أثناء إنشاء التذكرة. تأكد أن البوت يملك صلاحية Manage Channels وأن الإعدادات صحيحة.',
                ephemeral: true
            });
        }

        return;
    }

    if (customId === 'close_ticket') {
        try {
            const ticketOwnerId = interaction.channel.topic?.match(/ticket-owner:(\d+)/)?.[1];
            const ticketTypeId = interaction.channel.topic?.match(/ticket-type:([a-z_]+)/)?.[1];
            const ticketType = ticketTypes[ticketTypeId];
            const member = await guild.members.fetch(user.id);

            const isTicketOwner = ticketOwnerId === user.id;
            const isSupportRole = ticketType?.roleId ? member.roles.cache.has(ticketType.roleId) : false;
            const isAdmin = member.permissions.has(PermissionsBitField.Flags.ManageChannels);

            if (!isTicketOwner && !isSupportRole && !isAdmin) {
                await interaction.reply({
                    content: 'فقط صاحب التذكرة أو فريق الدعم أو الإدارة يمكنهم إغلاق هذه التذكرة.',
                    ephemeral: true
                });
                return;
            }

            await interaction.reply({
                embeds: [
                    new EmbedBuilder()
                        .setColor(0xED4245)
                        .setTitle('جاري إغلاق التذكرة')
                        .setDescription('سيتم حذف هذه القناة بعد 5 ثوانٍ.')
                        .setTimestamp()
                ]
            });

            setTimeout(() => {
                interaction.channel.delete().catch(console.error);
            }, 5000);
        } catch (error) {
            console.error('Error closing ticket:', error);

            if (!interaction.replied) {
                await interaction.reply({
                    content: 'تعذر إغلاق التذكرة حاليًا. حاول مرة أخرى.',
                    ephemeral: true
                });
            }
        }
    }
});

const token = process.env.DISCORD_TOKEN || config.token;

if (!token) {
    throw new Error('Bot token is missing. Set DISCORD_TOKEN or add it to config.json.');
}

client.login(token);
