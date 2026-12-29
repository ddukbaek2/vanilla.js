//==============================================================================
// 씬 에디터의 내장 나무와 꽃이 쓰는 그림 짓기. (잎 뭉치, 침엽수 가지, 꽃, 모두 셈으로 그린 것)
// - 실행: node tools/sceneviewer/buildfoliage.mjs  (cwebp 가 있어야 한다)
// - 나오는 것: scenes/foliage-<이름>.png (나무의 GLB 에 넣는 잎, 아래 1/8 은 나무껍질), scenes/foliage-<이름>.webp (엇갈린 판에 붙이는 꽃)
//   그림은 저장소에 두므로, 무늬를 고칠 때만 돌린다. 나무의 모양은 foliageassets.js 가 짓는다.
//==============================================================================
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";

const SAMPLE_COUNT = 3; // 한 화소를 가로세로로 나눠 그리는 수.
const SHADE_COUNT = 24; // 팔레트의 색 줄 하나의 밝기 수.
const ALPHA_COUNT = 5;
const BARK_SHARE = 1 / 8; // 나무 그림에서 껍질이 차지하는 아래쪽.
const outputDirectory = join(dirname(fileURLToPath(import.meta.url)), "scenes");

function createRandom(seed) {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let value = Math.imul(state ^ (state >>> 15), state | 1);
		value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
		return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
	};
}

function clamp(value) {
	return Math.min(Math.max(value, 0), 1);
}

//==============================================================================
// 색 줄(ramp)의 번호와 밝기로 그리는 판. (뒤에 그린 것이 위에 온다)
//==============================================================================
class Canvas {
	constructor(size) {
		this.size = size;
		this.width = size * SAMPLE_COUNT;
		this.ramps = new Int8Array(this.width * this.width).fill(-1);
		this.shades = new Float32Array(this.width * this.width);
	}

	//==============================================================================
	// 네모 안에서 read(x, y) 가 준 밝기로 칠하기. (화소 좌표, 위가 0, null 이면 그대로)
	//==============================================================================
	paint(left, top, right, bottom, ramp, read) {
		const from = (value) => Math.max(0, Math.floor(value * SAMPLE_COUNT));
		const to = (value) => Math.min(this.width - 1, Math.ceil(value * SAMPLE_COUNT));
		for (let row = from(top); row <= to(bottom); ++row) {
			for (let column = from(left); column <= to(right); ++column) {
				const shade = read((column + 0.5) / SAMPLE_COUNT, (row + 0.5) / SAMPLE_COUNT);
				if (shade !== null) {
					this.ramps[row * this.width + column] = ramp;
					this.shades[row * this.width + column] = clamp(shade);
				}
			}
		}
	}

	//==============================================================================
	// 뿌리에서 끝으로 뻗는 잎 하나. (가운데 줄은 어둡게, 한쪽 면은 밝게)
	//==============================================================================
	paintLeaf(x, y, angle, length, width, ramp, shade) {
		const [alongX, alongY] = [Math.cos(angle), Math.sin(angle)];
		this.paint(x - length, y - length, x + length, y + length, ramp, (pointX, pointY) => {
			const along = ((pointX - x) * alongX + (pointY - y) * alongY) / length;
			const across = ((pointX - x) * -alongY + (pointY - y) * alongX) / width;
			if (along < 0 || along > 1 || Math.abs(across) > Math.pow(Math.sin(Math.PI * Math.pow(along, 0.75)), 0.9) * 0.5) {
				return null;
			}
			return shade + across * 0.16 + along * 0.12 - (Math.abs(across) < 0.05 ? 0.12 : 0);
		});
	}

	//==============================================================================
	// 끝으로 가며 가늘어지는 줄. (bend 는 끝이 옆으로 휘는 화소)
	//==============================================================================
	paintStroke(x, y, angle, length, width, ramp, shade, bend = 0) {
		const [alongX, alongY] = [Math.cos(angle), Math.sin(angle)];
		const reach = length + Math.abs(bend) + width;
		this.paint(x - reach, y - reach, x + reach, y + reach, ramp, (pointX, pointY) => {
			const along = ((pointX - x) * alongX + (pointY - y) * alongY) / length;
			const across = (pointX - x) * -alongY + (pointY - y) * alongX - bend * along * along;
			return along >= 0 && along <= 1 && Math.abs(across) <= width * (1 - along * 0.75) * 0.5 ? shade + along * 0.15 : null;
		});
	}

	paintDisk(x, y, radiusX, radiusY, ramp, shade) {
		this.paint(x - radiusX, y - radiusY, x + radiusX, y + radiusY, ramp, (pointX, pointY) => {
			const distance = Math.hypot((pointX - x) / radiusX, (pointY - y) / radiusY);
			return distance <= 1 ? shade - (pointY - y) / radiusY * 0.15 - distance * 0.1 : null;
		});
	}

	//==============================================================================
	// 화소마다 { ramp, shade, alpha }. (비치는 곳은 가까운 색으로 번지게 채워, 멀어져도 테두리가 검어지지 않는다)
	//==============================================================================
	readPixels() {
		const { size } = this;
		const pixels = Array.from({ length: size * size }, (item, index) => {
			const [column, row] = [index % size, Math.floor(index / size)];
			const countTable = new Map();
			let shade = 0;
			let count = 0;
			for (let sample = 0; sample < SAMPLE_COUNT * SAMPLE_COUNT; ++sample) {
				const offset = (row * SAMPLE_COUNT + Math.floor(sample / SAMPLE_COUNT)) * this.width + column * SAMPLE_COUNT + sample % SAMPLE_COUNT;
				if (this.ramps[offset] >= 0) {
					countTable.set(this.ramps[offset], (countTable.get(this.ramps[offset]) ?? 0) + 1);
					shade += this.shades[offset];
					count += 1;
				}
			}
			return count > 0 ? { ramp: [...countTable].sort((first, second) => second[1] - first[1])[0][0], shade: shade / count, alpha: count / (SAMPLE_COUNT * SAMPLE_COUNT) } : null;
		});
		let isFilled = pixels.some((pixel) => pixel !== null);
		while (isFilled) {
			isFilled = false;
			const source = pixels.slice();
			source.forEach((pixel, index) => {
				if (pixel === null) {
					const [column, row] = [index % size, Math.floor(index / size)];
					const near = [[-1, 0], [1, 0], [0, -1], [0, 1]].map(([x, y]) => column + x >= 0 && column + x < size && row + y >= 0 && row + y < size ? source[(row + y) * size + column + x] : null).filter((entry) => entry !== null);
					if (near.length > 0) {
						pixels[index] = { ramp: near[0].ramp, shade: near.reduce((sum, entry) => sum + entry.shade, 0) / near.length, alpha: 0 };
						isFilled = true;
					}
				}
			});
		}
		return pixels;
	}
}

//==============================================================================
// 팔레트 PNG. (색 줄마다 어두운 색에서 밝은 색까지, 비침은 몇 단계)
//==============================================================================
function encodePng(canvas, rampList) {
	const { size } = canvas;
	const rows = Buffer.alloc((size + 1) * size);
	const usedTable = new Map();
	canvas.readPixels().forEach(({ ramp, shade, alpha }, index) => {
		const key = (ramp * SHADE_COUNT + Math.round(shade * (SHADE_COUNT - 1))) * ALPHA_COUNT + Math.round(alpha * (ALPHA_COUNT - 1));
		if (!usedTable.has(key)) {
			usedTable.set(key, usedTable.size);
		}
		rows[Math.floor(index / size) * (size + 1) + 1 + index % size] = usedTable.get(key);
	});
	if (usedTable.size > 256) {
		throw new Error(`팔레트가 넘친다. (${usedTable.size})`);
	}
	const palette = Buffer.alloc(usedTable.size * 3);
	const alphas = Buffer.alloc(usedTable.size);
	for (const [key, index] of usedTable) {
		const [dark, light] = rampList[Math.floor(key / ALPHA_COUNT / SHADE_COUNT)];
		const shade = Math.floor(key / ALPHA_COUNT) % SHADE_COUNT / (SHADE_COUNT - 1);
		palette.set(dark.map((value, channel) => Math.round((value + (light[channel] - value) * shade) * 255)), index * 3);
		alphas[index] = Math.round(key % ALPHA_COUNT / (ALPHA_COUNT - 1) * 255);
	}
	const header = Buffer.alloc(13);
	header.writeUInt32BE(size, 0);
	header.writeUInt32BE(size, 4);
	header.set([8, 3, 0, 0, 0], 8);
	const chunkList = [["IHDR", header], ["PLTE", palette], ["tRNS", alphas], ["IDAT", deflateSync(rows, { level: 9 })], ["IEND", Buffer.alloc(0)]].map(([name, bytes]) => {
		const body = Buffer.concat([Buffer.from(name, "latin1"), bytes]);
		const chunk = Buffer.alloc(body.length + 8);
		chunk.writeUInt32BE(bytes.length, 0);
		body.copy(chunk, 4);
		chunk.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
		return chunk;
	});
	return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ...chunkList]);
}

//==============================================================================
// 아래쪽의 나무껍질. (세로로 갈라진 줄)
//==============================================================================
function paintBark(canvas, random, ramp) {
	const top = canvas.size * (1 - BARK_SHARE);
	const columnList = Array.from({ length: canvas.size + 1 }, () => random());
	canvas.paint(0, top, canvas.size, canvas.size, ramp, (x, y) => {
		const wave = x + Math.sin(y * 0.5 + x * 0.2) * 1.2;
		const column = Math.min(Math.max(Math.floor(wave / 3), 0), canvas.size);
		return 0.25 + columnList[column] * 0.55 - (wave / 3 % 1 < 0.25 ? 0.22 : 0);
	});
}

//==============================================================================
// 잎 뭉치. (가운데에서 바깥으로 뻗는 잎, 뒤의 잎일수록 어둡다)
//==============================================================================
function drawBroadleaf() {
	const canvas = new Canvas(256);
	const random = createRandom(5);
	const [centerX, centerY] = [128, 112];
	const leafCount = 120;
	for (let index = 0; index < leafCount; ++index) {
		const depth = index / leafCount;
		const angle = random() * Math.PI * 2;
		const distance = Math.sqrt(random()) * (depth < 0.82 ? 1 - depth * 0.35 : 0.3);
		const [x, y] = [centerX + Math.cos(angle) * distance * 84, centerY + Math.sin(angle) * distance * 72];
		const length = 30 + random() * 12;
		canvas.paintLeaf(x, y, angle + (random() - 0.5) * 1.5, length, length * 0.52, 0, 0.12 + depth * 0.55 + random() * 0.2);
	}
	paintBark(canvas, random, 1);
	return encodePng(canvas, [[[0.1, 0.19, 0.05], [0.5, 0.66, 0.24]], [[0.17, 0.12, 0.08], [0.5, 0.4, 0.3]]]);
}

//==============================================================================
// 침엽수 가지. (왼쪽 뿌리에서 오른쪽 끝으로, 곁가지마다 바늘잎)
//==============================================================================
function drawConifer() {
	const canvas = new Canvas(256);
	const random = createRandom(9);
	const middle = 112;
	const twigCount = 13;
	const paintTwig = (x, y, angle, length, depth) => {
		canvas.paintStroke(x, y, angle, length, 5, 1, 0.3);
		const needleCount = Math.round(length / 2.1);
		for (let index = 0; index < needleCount; ++index) {
			const along = index / needleCount;
			const side = index % 2 === 0 ? 1 : -1;
			const [needleX, needleY] = [x + Math.cos(angle) * length * along, y + Math.sin(angle) * length * along];
			canvas.paintStroke(needleX, needleY, angle + side * (0.75 + random() * 0.3), 15 + random() * 6, 4.4, 0, 0.15 + depth * 0.4 + along * 0.25 + random() * 0.15);
		}
	};
	for (let index = 0; index < twigCount; ++index) {
		const along = index / twigCount;
		for (const side of [-1, 1]) {
			paintTwig(8 + along * 215, middle, side * (0.85 - along * 0.3 + random() * 0.15), Math.sin(Math.PI * Math.min(along + 0.22, 1)) * 92 + 14, 0.2 + random() * 0.5);
		}
	}
	paintTwig(4, middle, 0, 232, 0.8);
	paintBark(canvas, random, 1);
	return encodePng(canvas, [[[0.04, 0.12, 0.07], [0.3, 0.47, 0.24]], [[0.15, 0.1, 0.07], [0.44, 0.33, 0.25]]]);
}

//==============================================================================
// 꽃. (줄기와 잎, 옆에서 본 꽃송이)
//==============================================================================
function drawFlower(petalColors, centerColors, paintHead, seed) {
	const canvas = new Canvas(128);
	const random = createRandom(seed);
	for (let index = 0; index < 11; ++index) {
		canvas.paintStroke(64 + (random() - 0.5) * 60, 128, -Math.PI / 2 + (random() - 0.5) * 0.7, 40 + random() * 34, 5.5, 0, 0.15 + random() * 0.4, (random() - 0.5) * 16);
	}
	for (const [x, height, size, bend] of [[34, 78, 13, -6], [66, 104, 16, 3], [97, 88, 14, 7], [50, 54, 11, -2], [82, 58, 11, 4]]) {
		canvas.paintStroke(x, 128, -Math.PI / 2, height, 4, 0, 0.45, bend);
		paintHead(canvas, x + bend, 128 - height, size, random);
	}
	return encodePng(canvas, [[[0.12, 0.24, 0.06], [0.5, 0.66, 0.26]], petalColors, centerColors]);
}

function paintDaisy(canvas, x, y, size, random) {
	for (let index = 0; index < 13; ++index) {
		const angle = index / 13 * Math.PI * 2 + random() * 0.2;
		canvas.paintLeaf(x, y, angle, size, size * 0.42, 1, 0.55 + random() * 0.3 - Math.sin(angle) * 0.12);
	}
	canvas.paintDisk(x, y, size * 0.32, size * 0.3, 2, 0.75);
}

function paintPoppy(canvas, x, y, size, random) {
	for (const [offsetX, offsetY, radius, shade] of [[-0.42, -0.1, 0.62, 0.45], [0.42, -0.08, 0.62, 0.5], [0, -0.38, 0.6, 0.62], [0, 0.18, 0.62, 0.8]]) {
		canvas.paintDisk(x + offsetX * size, y + offsetY * size, radius * size, radius * size * 0.86, 1, shade + random() * 0.1);
	}
	canvas.paintDisk(x, y, size * 0.2, size * 0.18, 2, 0.4);
}

writeFileSync(join(outputDirectory, "foliage-broadleaf.png"), drawBroadleaf());
writeFileSync(join(outputDirectory, "foliage-conifer.png"), drawConifer());
const temporaryDirectory = mkdtempSync(join(tmpdir(), "foliage-"));
for (const [name, bytes] of [
	["daisy", drawFlower([[0.62, 0.63, 0.7], [1, 1, 0.97]], [[0.6, 0.36, 0.04], [1, 0.82, 0.2]], paintDaisy, 3)],
	["poppy", drawFlower([[0.42, 0.03, 0.03], [0.93, 0.2, 0.12]], [[0.05, 0.05, 0.05], [0.3, 0.3, 0.16]], paintPoppy, 8)],
]) {
	const pngPath = join(temporaryDirectory, name + ".png");
	writeFileSync(pngPath, bytes);
	execFileSync("cwebp", ["-quiet", "-q", "84", "-m", "6", "-exact", "-alpha_q", "80", pngPath, "-o", join(outputDirectory, `foliage-${name}.webp`)]);
}
rmSync(temporaryDirectory, { recursive: true });
console.log("built: scenes/foliage-*.png, scenes/foliage-*.webp");
