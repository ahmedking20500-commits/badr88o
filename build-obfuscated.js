const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const rootDir = __dirname;
const sourcePath = path.join(rootDir, 'index.js');
const configPath = path.join(rootDir, 'config.json');
const distDir = path.join(rootDir, 'dist');
const outputPath = path.join(distDir, 'bot.obfuscated.js');
const runtimeFileName = 'index.runtime.js';
const configRequireLine = "const config = require('./config.json');";

function chunkString(value, size) {
    const chunks = [];

    for (let index = 0; index < value.length; index += size) {
        chunks.push(value.slice(index, index + size));
    }

    return chunks;
}

function xorBuffer(buffer, key) {
    const output = Buffer.allocUnsafe(buffer.length);

    for (let index = 0; index < buffer.length; index += 1) {
        output[index] = buffer[index] ^ key[index % key.length];
    }

    return output;
}

function prepareSource(sourceCode, configObject) {
    const inlineConfig = `const config = ${JSON.stringify(configObject)};`;

    if (!sourceCode.includes(configRequireLine)) {
        throw new Error('Unable to inline config.json because the expected require line was not found.');
    }

    return sourceCode.replace(configRequireLine, inlineConfig);
}

function buildWrapper(payloadBase64, keyBase64) {
    const payloadChunks = JSON.stringify(chunkString(payloadBase64, 88), null, 4);
    const keyChunks = JSON.stringify(chunkString(keyBase64, 44), null, 4);
    const runtimePath = JSON.stringify(path.join(rootDir, runtimeFileName));
    const rootPath = JSON.stringify(rootDir);

    return `'use strict';
const path = require('path');
const zlib = require('zlib');

const payloadChunks = ${payloadChunks};
const keyChunks = ${keyChunks};

function xorBuffer(buffer, key) {
    const output = Buffer.allocUnsafe(buffer.length);

    for (let index = 0; index < buffer.length; index += 1) {
        output[index] = buffer[index] ^ key[index % key.length];
    }

    return output;
}

function decodeSource() {
    const encrypted = Buffer.from(payloadChunks.join(''), 'base64');
    const key = Buffer.from(keyChunks.join(''), 'base64');
    const compressed = xorBuffer(encrypted, key);
    return zlib.inflateSync(compressed).toString('utf8');
}

const runtimePath = ${runtimePath};
const runtimeModule = new module.constructor(runtimePath, module.parent);
runtimeModule.filename = runtimePath;
runtimeModule.path = ${rootPath};
runtimeModule.paths = module.constructor._nodeModulePaths(${rootPath});
runtimeModule._compile(decodeSource(), runtimePath);
`;
}

function main() {
    const sourceCode = fs.readFileSync(sourcePath, 'utf8');
    const configObject = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    const preparedSource = prepareSource(sourceCode, configObject);
    const compressedSource = zlib.deflateSync(Buffer.from(preparedSource, 'utf8'), {
        level: zlib.constants.Z_BEST_COMPRESSION
    });
    const key = crypto.randomBytes(32);
    const encryptedPayload = xorBuffer(compressedSource, key);
    const wrapper = buildWrapper(encryptedPayload.toString('base64'), key.toString('base64'));

    fs.mkdirSync(distDir, { recursive: true });
    fs.writeFileSync(outputPath, wrapper, 'utf8');

    console.log(`Obfuscated bot written to ${outputPath}`);
}

main();
