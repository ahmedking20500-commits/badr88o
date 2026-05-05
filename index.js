const fs = require('fs');
const path = require('path');
const {
    Client,
    GatewayIntentBits,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder,
    Events,
    ChannelType,
    MessageFlags,
    PermissionsBitField,
    EmbedBuilder,
    AttachmentBuilder
} = require('discord.js');
const config = require('./config.json');

const PANEL_COLOR = 0xD4AF37;
const PANEL_IMAGE_CANDIDATES = ['badr.png', 'image.png', 'image.jpg', 'image.jpeg'];
const CONTROL_PANEL_BUTTON_IDS = ['ticket_admin', 'ticket_team'];
const SUBSCRIPTION_BUTTON_ID = 'subscription_purchase_button';
const SUBSCRIPTION_MENU_ID = 'subscription_purchase_select';
const SUBSCRIPTION_MENU_OPTION_EGYPT = 'subscription_egypt';
const SUBSCRIPTION_MENU_OPTION_USD = 'subscription_usd';
const SUBSCRIPTION_INFO_HEADER = '**Subscription Details:**';
const PANEL_FETCH_LIMIT = 100;
const PANEL_REQUEST_TIMEOUT = 60_000;
const PANEL_RECOVERY_DELAY_MS = 2_500;
const controlPanelUpdates = new Map();
const ticketTypes = {
    ticket_admin: {
        roleId: config.adminRoleId,
        slug: 'subscription',
        title: 'جاري الاشتراكات',
        emoji: '📋',
        color: 0x5865F2,
        buttonLabel: 'جاري الاشتراكات',
        panelFieldName: '📋 جاري الاشتراكات',
        panelFieldValue: [
            '• لمتابعة طلبات الاشتراك',
            '• للاستفسار عن حالة الطلب',
            '• لمراجعة التفاصيل الخاصة بالاشتراكات'
        ].join('\n')
    },
    ticket_team: {
        roleId: config.teamRoleId,
        slug: 'streamer',
        title: 'تقديم يوتيوبر / ستريمر',
        emoji: '🎥',
        color: 0x57F287,
        buttonLabel: 'تقديم يوتيوبر / ستريمر',
        panelFieldName: '🎥 تقديم يوتيوبر / ستريمر',
        panelFieldValue: [
            '• إذا كنت صانع محتوى أو ستريمر',
            '• أرسل روابطك وأعمالك السابقة',
            '• سيتم مراجعة طلبك والرد عليك'
        ].join('\n')
    }
};

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent
    ],
    presence: {
        status: 'idle'
    },
    rest: {
        timeout: PANEL_REQUEST_TIMEOUT
    }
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

function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function buildTicketButtons() {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('ticket_admin')
            .setLabel(ticketTypes.ticket_admin.buttonLabel)
            .setEmoji(ticketTypes.ticket_admin.emoji)
            .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
            .setCustomId('ticket_team')
            .setLabel(ticketTypes.ticket_team.buttonLabel)
            .setEmoji(ticketTypes.ticket_team.emoji)
            .setStyle(ButtonStyle.Success)
    );
}

function buildPanelPayload(options = {}) {
    const { includeFiles = true, imageUrl = null } = options;
    const attachment = includeFiles ? getPanelAttachment() : null;
    const embed = new EmbedBuilder()
        .setColor(PANEL_COLOR)
        .setTitle('BLOOD RAVEN | قائمة التحكم')
        .setDescription([
            'مرحبًا بك في قائمة BLOOD RAVEN الرسمية.',
            '',
            '**يرجى اختيار القسم المناسب من الأزرار بالأسفل:**',
            '• سيتم فتح تذكرة خاصة بك مباشرة.',
            '• اكتب طلبك بشكل واضح ومنظم.',
            '• انتظر رد الفريق داخل التذكرة.'
        ].join('\n'))
        .addFields(
            {
                name: ticketTypes.ticket_admin.panelFieldName,
                value: ticketTypes.ticket_admin.panelFieldValue,
                inline: false
            },
            {
                name: ticketTypes.ticket_team.panelFieldName,
                value: ticketTypes.ticket_team.panelFieldValue,
                inline: false
            }
        )
        .setTimestamp();

    const botAvatar = client.user?.displayAvatarURL({ size: 512 });
    if (botAvatar) {
        embed.setThumbnail(botAvatar);
    }

    if (attachment) {
        embed.setImage(`attachment://${attachment.name}`);
    } else if (imageUrl) {
        embed.setImage(imageUrl);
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

function getTicketTypeFromChannel(channel) {
    const ticketTypeId = channel.topic?.match(/ticket-type:([a-z_]+)/)?.[1];
    return ticketTypes[ticketTypeId] || null;
}

function isControlPanelMessage(message) {
    if (message.author.id !== client.user.id || message.components.length === 0) {
        return false;
    }

    return message.components.some(row =>
        row.components.some(component => CONTROL_PANEL_BUTTON_IDS.includes(component.customId))
    );
}

function isSubscriptionMenuMessage(message) {
    if (message.author.id !== client.user.id || message.components.length === 0) {
        return false;
    }

    return message.components.some(row =>
        row.components.some(component => component.customId === SUBSCRIPTION_MENU_ID)
    );
}

function isSubscriptionInfoMessage(message) {
    return message.author.id === client.user.id &&
        typeof message.content === 'string' &&
        message.content.startsWith(SUBSCRIPTION_INFO_HEADER);
}

function isAbortLikeError(error) {
    return error?.name === 'AbortError' || String(error?.message || '').includes('This operation was aborted');
}

function isUnknownChannelError(error) {
    return error?.code === 10003 || String(error?.message || '').includes('Unknown Channel');
}

async function getControlPanelMessages(channel) {
    const messages = await channel.messages.fetch({ limit: PANEL_FETCH_LIMIT });

    return [...messages.values()]
        .filter(isControlPanelMessage)
        .sort((left, right) => right.createdTimestamp - left.createdTimestamp);
}

async function getSubscriptionMenuMessages(channel) {
    try {
        const messages = await channel.messages.fetch({ limit: PANEL_FETCH_LIMIT });

        return [...messages.values()]
            .filter(isSubscriptionMenuMessage)
            .sort((left, right) => right.createdTimestamp - left.createdTimestamp);
    } catch (error) {
        if (isUnknownChannelError(error)) {
            return null;
        }

        throw error;
    }
}

async function getSubscriptionInfoMessages(channel) {
    try {
        const messages = await channel.messages.fetch({ limit: PANEL_FETCH_LIMIT });

        return [...messages.values()]
            .filter(isSubscriptionInfoMessage)
            .sort((left, right) => right.createdTimestamp - left.createdTimestamp);
    } catch (error) {
        if (isUnknownChannelError(error)) {
            return null;
        }

        throw error;
    }
}

async function sendControlPanel(channel) {
    try {
        return await channel.send(buildPanelPayload());
    } catch (error) {
        if (!isAbortLikeError(error)) {
            throw error;
        }

        await wait(PANEL_RECOVERY_DELAY_MS);
        const recoveredMessage = (await getControlPanelMessages(channel))[0];

        if (recoveredMessage) {
            return recoveredMessage;
        }

        throw error;
    }
}

async function editControlPanel(message) {
    const existingImageUrl = message.attachments.first()?.url || null;

    try {
        return await message.edit(buildPanelPayload({
            includeFiles: false,
            imageUrl: existingImageUrl
        }));
    } catch (error) {
        if (!isAbortLikeError(error)) {
            throw error;
        }

        await wait(PANEL_RECOVERY_DELAY_MS);
        return message.fetch();
    }
}

async function upsertControlPanel(channel) {
    const panelMessages = await getControlPanelMessages(channel);
    let panelMessage = null;

    if (panelMessages.length > 0) {
        panelMessage = await editControlPanel(panelMessages[0]);
    } else {
        panelMessage = await sendControlPanel(channel);
    }

    const duplicates = (await getControlPanelMessages(channel))
        .filter(message => message.id !== panelMessage.id);

    for (const duplicate of duplicates) {
        await duplicate.delete().catch(() => { });
    }

    return panelMessage;
}

async function syncControlPanel(channel) {
    const existingTask = controlPanelUpdates.get(channel.id);

    if (existingTask) {
        return existingTask;
    }

    const task = upsertControlPanel(channel)
        .finally(() => controlPanelUpdates.delete(channel.id));

    controlPanelUpdates.set(channel.id, task);
    return task;
}

function buildCloseButton() {
    return new ButtonBuilder()
        .setCustomId('close_ticket')
        .setLabel('إغلاق التكت')
        .setEmoji('🔒')
        .setStyle(ButtonStyle.Danger);
}

function buildSubscriptionButton() {
    return new ButtonBuilder()
        .setCustomId(SUBSCRIPTION_BUTTON_ID)
        .setLabel('للاشتراك')
        .setEmoji('🛒')
        .setStyle(ButtonStyle.Secondary);
}

function buildTicketActionRow(ticketType) {
    const row = new ActionRowBuilder().addComponents(buildCloseButton());

    if (ticketType.slug === 'subscription') {
        row.addComponents(buildSubscriptionButton());
    }

    return row;
}

function buildSubscriptionMenuRow(selectedValue = null) {
    return new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId(SUBSCRIPTION_MENU_ID)
            .setPlaceholder('Select payment type')
            .addOptions([
                {
                    label: 'Egypt',
                    description: 'Bypass / hack price in EGP',
                    value: SUBSCRIPTION_MENU_OPTION_EGYPT,
                    default: selectedValue === SUBSCRIPTION_MENU_OPTION_EGYPT
                },
                {
                    label: 'USD / Global',
                    description: 'Hack + bypass price in USDT',
                    value: SUBSCRIPTION_MENU_OPTION_USD,
                    default: selectedValue === SUBSCRIPTION_MENU_OPTION_USD
                }
            ])
    );
}

function buildSubscriptionInfoContent(selectedValue) {
    if (selectedValue === SUBSCRIPTION_MENU_OPTION_EGYPT) {
        return [
            SUBSCRIPTION_INFO_HEADER,
            '',
            'Bypass + hack price: 1100 EGP',
            'Bypass only price: 850 EGP',
            'Payment method: Vodafone Cash',
            'Vodafone Cash number: 01013276008'
        ].join('\n');
    }

    return [
        SUBSCRIPTION_INFO_HEADER,
        '',
        'Hack + bypass price: 30 USDT',
        'Bypass only price: 15 USDT',
        'Payment method: Binance'
    ].join('\n');
}

function buildSubscriptionMenuPayload(selectedValue = null) {
    return {
        components: [buildSubscriptionMenuRow(selectedValue)],
        embeds: []
    };
}

async function upsertSubscriptionMenu(channel, selectedValue = null) {
    if (!channel?.messages || typeof channel.send !== 'function') {
        return null;
    }

    const menuMessages = await getSubscriptionMenuMessages(channel);

    if (menuMessages === null) {
        return null;
    }

    if (menuMessages.length > 0) {
        const menuMessage = menuMessages[0];
        try {
            await menuMessage.edit(buildSubscriptionMenuPayload(selectedValue));
        } catch (error) {
            if (isUnknownChannelError(error)) {
                return null;
            }

            throw error;
        }

        for (const duplicate of menuMessages.slice(1)) {
            await duplicate.delete().catch(() => { });
        }

        return menuMessage;
    }

    try {
        return await channel.send(buildSubscriptionMenuPayload(selectedValue));
    } catch (error) {
        if (isUnknownChannelError(error)) {
            return null;
        }

        throw error;
    }
}

async function upsertSubscriptionInfo(channel, selectedValue) {
    if (!channel?.messages || typeof channel.send !== 'function') {
        return null;
    }

    const infoMessages = await getSubscriptionInfoMessages(channel);

    if (infoMessages === null) {
        return null;
    }

    const payload = {
        content: buildSubscriptionInfoContent(selectedValue),
        embeds: [],
        components: []
    };

    if (infoMessages.length > 0) {
        const infoMessage = infoMessages[0];
        try {
            await infoMessage.edit(payload);
        } catch (error) {
            if (isUnknownChannelError(error)) {
                return null;
            }

            throw error;
        }

        for (const duplicate of infoMessages.slice(1)) {
            await duplicate.delete().catch(() => { });
        }

        return infoMessage;
    }

    try {
        return await channel.send(payload);
    } catch (error) {
        if (isUnknownChannelError(error)) {
            return null;
        }

        throw error;
    }
}

function buildTicketWelcomeEmbed(ticketType, user) {
    if (ticketType.slug === 'streamer') {
        return new EmbedBuilder()
            .setColor(ticketType.color)
            .setTitle(`${ticketType.emoji} ${ticketType.title}`)
            .setDescription([
                'أهلاً بك، تم فتح تكت التقديم الخاص بك بنجاح.',
                'يرجى إرسال بياناتك كاملة داخل هذه التذكرة، وسيقوم فريق المراجعة بالرد عليك في أقرب وقت ممكن.'
            ].join('\n\n'))
            .addFields(
                {
                    name: 'بيانات التقديم المطلوبة',
                    value: [
                        '• اسمك',
                        '• سنك',
                        '• مواصفات الجهاز',
                        '• كنت شغال مع تيم مين',
                        '• ما سبب خروجك منهم'
                    ].join('\n')
                },
                {
                    name: 'ملاحظات مهمة',
                    value: [
                        '• يفضل أن يكون التقديم مرتبًا وواضحًا.',
                        '• يمكنك إرفاق صور أو إثباتات تدعم طلبك.',
                        '• انتظر رد الفريق داخل هذه التذكرة.'
                    ].join('\n')
                }
            );
    }

    return new EmbedBuilder()
        .setColor(ticketType.color)
        .setTitle(`${ticketType.emoji} ${ticketType.title}`)
        .setDescription([
            'أهلاً بك، تم فتح تكت الاشتراكات بنجاح.',
            'سيقوم فريق المراجعة بالرد عليك في أقرب وقت ممكن.'
        ].join('\n\n'))
        .addFields(
            {
                name: 'الاشتراك والاستفسار',
                value: ['الاشتراك', 'الاستفسار'].join('\n')
            },
            {
                name: 'ملاحظات مهمة',
                value: [
                    '• اكتب طلبك بشكل مرتب ومباشر.',
                    '• تجنب تكرار الرسائل أو المنشن.',
                    '• انتظر رد الإدارة داخل التذكرة.',
                    '• استخدم زر الإغلاق بعد الانتهاء.'
                ].join('\n')
            }
        );
}

client.once(Events.ClientReady, readyClient => {
    readyClient.user.setStatus('idle');
    console.log(`Ready! Logged in as ${readyClient.user.tag}`);
});

client.on(Events.MessageCreate, async message => {
    if (message.author.bot || message.content !== '!badr') {
        return;
    }

    if (!message.member?.permissions.has(PermissionsBitField.Flags.Administrator)) {
        await message.reply('ليس لديك صلاحية لاستخدام هذا الأمر.');
        return;
    }

    try {
        await syncControlPanel(message.channel);
        await message.delete().catch(() => { });
    } catch (error) {
        console.error('Error updating control panel:', error);
        await message.reply('حدث خطأ أثناء تحديث قائمة التحكم. حاول مرة أخرى بعد ثوانٍ قليلة.').catch(() => { });
    }
});

client.on(Events.InteractionCreate, async interaction => {
    if (interaction.isStringSelectMenu()) {
        if (interaction.customId !== SUBSCRIPTION_MENU_ID) {
            return;
        }

        const ticketType = getTicketTypeFromChannel(interaction.channel);

        if (ticketType?.slug !== 'subscription') {
            await interaction.reply({
                content: 'هذه القائمة متاحة فقط داخل تكت الاشتراك.',
                flags: MessageFlags.Ephemeral
            });
            return;
        }

        try {
            await interaction.deferUpdate();
            const infoMessage = await upsertSubscriptionInfo(interaction.channel, interaction.values[0]);

            if (!infoMessage) {
                return;
            }

            await interaction.message.delete().catch(() => { });
        } catch (error) {
            if (!isUnknownChannelError(error)) {
                console.error('Error updating subscription info:', error);
            }
        }

        return;
    }

    if (!interaction.isButton()) {
        return;
    }

    const { customId, guild, user } = interaction;

    if (customId === 'ticket_admin' || customId === 'ticket_team') {
        const ticketType = ticketTypes[customId];

        if (!ticketType || !ticketType.roleId) {
            await interaction.reply({
                content: 'إعدادات هذا النوع من التذاكر غير مكتملة. تأكد من ضبط الرتبة داخل ملف الإعدادات.',
                flags: MessageFlags.Ephemeral
            });
            return;
        }

        const existingTicket = findExistingTicket(guild, user.id, customId);

        if (existingTicket) {
            await interaction.reply({
                content: `لديك تذكرة مفتوحة بالفعل هنا: <#${existingTicket.id}>`,
                flags: MessageFlags.Ephemeral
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

            const ticketEmbed = buildTicketWelcomeEmbed(ticketType, user);

            await channel.send({
                content: `<@${user.id}> <@&${ticketType.roleId}>`,
                embeds: [ticketEmbed],
                components: [buildTicketActionRow(ticketType)],
                allowedMentions: {
                    users: [user.id],
                    roles: [ticketType.roleId]
                }
            });

            await interaction.reply({
                content: `تم فتح التذكرة بنجاح: <#${channel.id}>`,
                flags: MessageFlags.Ephemeral
            });
        } catch (error) {
            console.error('Error creating ticket:', error);
            await interaction.reply({
                content: 'حدث خطأ أثناء إنشاء التذكرة. تأكد أن البوت يملك صلاحية Manage Channels وأن الإعدادات صحيحة.',
                flags: MessageFlags.Ephemeral
            });
        }

        return;
    }

    if (customId === SUBSCRIPTION_BUTTON_ID) {
        const ticketType = getTicketTypeFromChannel(interaction.channel);

        if (ticketType?.slug !== 'subscription') {
            await interaction.reply({
                content: 'هذا الزر متاح فقط داخل تكت الاشتراك.',
                flags: MessageFlags.Ephemeral
            });
            return;
        }

        try {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            const menuMessage = await upsertSubscriptionMenu(interaction.channel);

            if (!menuMessage) {
                await interaction.editReply('تم إغلاق التكت أو القناة لم تعد متاحة.');
                return;
            }

            await interaction.editReply('تم إرسال قائمة الاشتراك داخل التكت.');
        } catch (error) {
            console.error('Error showing subscription menu:', error);

            if (interaction.deferred || interaction.replied) {
                await interaction.editReply('تعذر فتح قائمة الاشتراك حاليًا. حاول مرة أخرى.').catch(() => { });
            } else {
                await interaction.reply({
                    content: 'تعذر فتح قائمة الاشتراك حاليًا. حاول مرة أخرى.',
                    flags: MessageFlags.Ephemeral
                }).catch(() => { });
            }
        }

        return;
    }

    if (customId === 'close_ticket') {
        try {
            const ticketOwnerId = interaction.channel.topic?.match(/ticket-owner:(\d+)/)?.[1];
            const ticketTypeId = interaction.channel.topic?.match(/ticket-type:([a-z_]+)/)?.[1];
            const ticketType = ticketTypes[ticketTypeId];
            const memberRoles = interaction.member?.roles?.cache;

            const isTicketOwner = ticketOwnerId === user.id;
            const isSupportRole = ticketType?.roleId ? memberRoles?.has(ticketType.roleId) : false;
            const isAdmin = interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageChannels);

            if (!isTicketOwner && !isSupportRole && !isAdmin) {
                await interaction.reply({
                    content: 'فقط صاحب التذكرة أو فريق الدعم أو الإدارة يمكنهم إغلاق هذه التذكرة.',
                    flags: MessageFlags.Ephemeral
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
                    flags: MessageFlags.Ephemeral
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
