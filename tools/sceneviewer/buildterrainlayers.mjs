//==============================================================================
// 씬 에디터가 새 지형에 넣는 레이어 그림 짓기. (풀, 흙, 바위, 모두 셈으로 지은 이음매 없는 무늬)
// - 실행: node tools/sceneviewer/buildterrainlayers.mjs  (cwebp 가 있어야 한다)
// - 나오는 것: scenes/terrain-<이름>.webp (바탕색), scenes/terrain-<이름>-normal.webp (노멀)
//   그림은 저장소에 두므로, 무늬를 고칠 때만 돌린다.
//==============================================================================
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";

const SIZE = 256;
const outputDirectory = join(dirname(fileURLToPath(import.meta.url)), "scenes");

//==============================================================================
// 씨앗이 같으면 같은 수를 내는 난수.
//==============================================================================
function createRandom(seed) {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let value = Math.imul(state ^ (state >>> 15), state | 1);
		value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
		return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
	};
}

function wrap(value, count) {
	return ((value % count) + count) % count;
}

function smooth(value) {
	return value * value * (3 - 2 * value);
}

function clamp(value) {
	return Math.min(Math.max(value, 0), 1);
}

function mix(first, second, amount) {
	return Array.isArray(first) ? first.map((value, index) => mix(value, second[index], amount)) : first + (second - first) * amount;
}

//==============================================================================
// 이음매 없는 노이즈. (한 변을 cellCount 칸으로 나눈 값 노이즈를 겹친다, 0 ~ 1)
//==============================================================================
function createNoise(seed, cellCount, octaveCount, gain = 0.5) {
	const octaveList = [];
	const random = createRandom(seed);
	let amplitude = 1;
	let total = 0;
	for (let octave = 0; octave < octaveCount; ++octave) {
		const count = cellCount * 2 ** octave;
		octaveList.push({ count: count, amplitude: amplitude, values: Float64Array.from({ length: count * count }, random) });
		total += amplitude;
		amplitude *= gain;
	}
	return (u, v) => octaveList.reduce((sum, { count, amplitude: weight, values }) => {
		const [x, y] = [wrap(u, 1) * count, wrap(v, 1) * count];
		const [column, row] = [Math.floor(x), Math.floor(y)];
		const [amountX, amountY] = [smooth(x - column), smooth(y - row)];
		const read = (offsetX, offsetY) => values[wrap(row + offsetY, count) * count + wrap(column + offsetX, count)];
		return sum + weight * mix(mix(read(0, 0), read(1, 0), amountX), mix(read(0, 1), read(1, 1), amountX), amountY);
	}, 0) / total;
}

//==============================================================================
// 이음매 없는 칸 무늬. (가장 가까운 점과 둘째 점까지의 거리, 칸 크기로 나눈 것)
//==============================================================================
function createCells(seed, cellCount) {
	const random = createRandom(seed);
	const pointList = Array.from({ length: cellCount * cellCount }, () => ({ x: random(), y: random(), value: random() }));
	return (u, v) => {
		const [x, y] = [wrap(u, 1) * cellCount, wrap(v, 1) * cellCount];
		const [column, row] = [Math.floor(x), Math.floor(y)];
		let [nearest, second, value] = [9, 9, 0];
		for (let offsetY = -1; offsetY <= 1; ++offsetY) {
			for (let offsetX = -1; offsetX <= 1; ++offsetX) {
				const point = pointList[wrap(row + offsetY, cellCount) * cellCount + wrap(column + offsetX, cellCount)];
				const distance = Math.hypot(column + offsetX + point.x - x, row + offsetY + point.y - y);
				if (distance < nearest) {
					[second, nearest, value] = [nearest, distance, point.value];
				}
				else if (distance < second) {
					second = distance;
				}
			}
		}
		return { nearest: nearest, second: second, value: value };
	};
}

//==============================================================================
// 풀. (짧은 잎을 겹겹이 심는다)
//==============================================================================
function createGrass() {
	const heights = new Float64Array(SIZE * SIZE);
	const colors = Array.from({ length: SIZE * SIZE }, () => [0.075, 0.115, 0.035]);
	const random = createRandom(11);
	const patch = createNoise(12, 6, 3);
	const bladeCount = 9000;
	for (let blade = 0; blade < bladeCount; ++blade) {
		const depth = blade / bladeCount;
		const [startX, startY] = [random() * SIZE, random() * SIZE];
		const angle = random() * Math.PI * 2;
		const bend = (random() - 0.5) * 0.12;
		const length = 9 + random() * 13;
		const tint = patch(startX / SIZE, startY / SIZE);
		const base = mix(mix([0.13, 0.21, 0.055], [0.30, 0.36, 0.11], clamp(tint * 1.1 - 0.15)), [0.42, 0.39, 0.17], random() < 0.06 ? 0.7 : 0);
		let [x, y, direction] = [startX, startY, angle];
		for (let step = 0; step < length; ++step) {
			const along = step / length;
			const width = 1.15 * (1 - along) + 0.35;
			for (let offset = -1; offset <= 1; ++offset) {
				const amount = clamp(width - Math.abs(offset) + 0.2);
				const index = wrap(Math.round(y + Math.cos(direction) * offset), SIZE) * SIZE + wrap(Math.round(x - Math.sin(direction) * offset), SIZE);
				const lit = (0.42 + 0.58 * depth) * (0.72 + 0.45 * along);
				colors[index] = mix(colors[index], base.map((value) => value * lit), amount);
				heights[index] = mix(heights[index], depth * 0.75 + along * 0.25, amount);
			}
			x += Math.cos(direction);
			y += Math.sin(direction);
			direction += bend;
		}
	}
	return { heights: heights, colors: colors, bump: 1.6 };
}

//==============================================================================
// 흙. (고운 알갱이와 드문 자갈)
//==============================================================================
function createDirt() {
	const broad = createNoise(21, 9, 4, 0.6);
	const grain = createNoise(22, 40, 3, 0.7);
	const edge = createNoise(26, 32, 2);
	const stones = createCells(23, 15);
	const crumbs = createCells(24, 34);
	const tone = createNoise(25, 5, 3);
	return paint((u, v) => {
		const stone = stones(u + (edge(u, v) - 0.5) * 0.045, v + (edge(v, u) - 0.5) * 0.045);
		const crumb = crumbs(u, v);
		const stoneAmount = stone.value > 0.74 ? smooth(clamp(((stone.value - 0.62) * 1.05 - stone.nearest) / 0.14)) : 0;
		const crumbAmount = clamp(0.55 - crumb.nearest) * crumb.value;
		const height = broad(u, v) * 0.5 + grain(u, v) * 0.22 + crumbAmount * 0.35 + stoneAmount * 0.42;
		const soil = mix([0.20, 0.135, 0.08], [0.40, 0.29, 0.185], clamp(broad(u, v) * 1.3 - 0.2 + (grain(u, v) - 0.5) * 0.55 + crumbAmount * 0.35));
		const rock = mix([0.27, 0.215, 0.155], [0.42, 0.35, 0.27], clamp(tone(u, v) + (grain(u, v) - 0.5) * 0.4));
		return { height: height, color: mix(soil, rock, stoneAmount * 0.8) };
	}, 2.6);
}

//==============================================================================
// 바위. (층이 진 덩어리와 금)
//==============================================================================
function createRock() {
	const warp = createNoise(31, 3, 4);
	const warpOther = createNoise(32, 3, 4);
	const broad = createNoise(33, 5, 6, 0.6);
	const ridges = [createNoise(37, 5, 1), createNoise(38, 11, 1), createNoise(39, 23, 1), createNoise(40, 47, 1)];
	const grain = createNoise(34, 48, 2, 0.7);
	const blocks = createCells(35, 5);
	return paint((u, v) => {
		const [offsetU, offsetV] = [(warp(u, v) - 0.5) * 0.42, (warpOther(u, v) - 0.5) * 0.42];
		const block = blocks(u + offsetU, v + offsetV);
		const blockEdge = smooth(clamp((block.second - block.nearest) / 0.3));
		// 산마루처럼 꺾인 노이즈를 겹쳐 깨진 면을 만든다.
		const ridge = ridges.reduce((sum, noise, index) => sum + (1 - Math.abs(noise(u + offsetU * 0.6, v + offsetV * 0.6) * 2 - 1)) * 0.5 ** index, 0) / 1.875;
		const height = broad(u + offsetU * 0.3, v) * 0.34 + ridge * 0.5 + block.value * 0.12 * blockEdge + blockEdge * 0.1 + (grain(u, v) - 0.5) * 0.06;
		const shade = clamp((height - 0.42) * 1.9 + (grain(u, v) - 0.5) * 0.25);
		const color = mix(mix([0.175, 0.165, 0.155], [0.50, 0.475, 0.44], shade), [0.36, 0.31, 0.24], clamp(broad(v, u) * 1.6 - 0.75) * 0.5);
		return { height: height, color: color.map((value) => value * (0.86 + 0.14 * blockEdge)) };
	}, 6);
}

function paint(read, bump) {
	const heights = new Float64Array(SIZE * SIZE);
	const colors = [];
	for (let row = 0; row < SIZE; ++row) {
		for (let column = 0; column < SIZE; ++column) {
			const { height, color } = read((column + 0.5) / SIZE, (row + 0.5) / SIZE);
			heights[row * SIZE + column] = height;
			colors.push(color);
		}
	}
	return { heights: heights, colors: colors, bump: bump };
}

//==============================================================================
// 높이에서 노멀. (+y 가 위인 접선 노멀, 그림의 위가 v 의 처음이다)
//==============================================================================
function createNormals({ heights, bump }) {
	return Array.from(heights, (height, index) => {
		const [column, row] = [index % SIZE, Math.floor(index / SIZE)];
		const read = (offsetX, offsetY) => heights[wrap(row + offsetY, SIZE) * SIZE + wrap(column + offsetX, SIZE)];
		const slopeX = (read(1, 0) - read(-1, 0)) * bump;
		const slopeY = (read(0, 1) - read(0, -1)) * bump;
		const length = Math.hypot(slopeX, slopeY, 1);
		return [-slopeX / length * 0.5 + 0.5, slopeY / length * 0.5 + 0.5, 0.5 / length + 0.5];
	});
}

//==============================================================================
// PNG 로 묶어 cwebp 로 줄이기.
//==============================================================================
function encodePng(colors) {
	const rows = Buffer.alloc((SIZE * 3 + 1) * SIZE);
	colors.forEach((color, index) => color.forEach((value, channel) => {
		rows[Math.floor(index / SIZE) * (SIZE * 3 + 1) + 1 + (index % SIZE) * 3 + channel] = Math.round(clamp(value) * 255);
	}));
	const header = Buffer.alloc(13);
	header.writeUInt32BE(SIZE, 0);
	header.writeUInt32BE(SIZE, 4);
	header.set([8, 2, 0, 0, 0], 8);
	const chunkList = [["IHDR", header], ["IDAT", deflateSync(rows)], ["IEND", Buffer.alloc(0)]].map(([name, bytes]) => {
		const body = Buffer.concat([Buffer.from(name, "latin1"), bytes]);
		const chunk = Buffer.alloc(body.length + 8);
		chunk.writeUInt32BE(bytes.length, 0);
		body.copy(chunk, 4);
		chunk.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
		return chunk;
	});
	return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ...chunkList]);
}

const temporaryDirectory = mkdtempSync(join(tmpdir(), "terrainlayers-"));
for (const [name, layer] of [["grass", createGrass()], ["dirt", createDirt()], ["rock", createRock()]]) {
	for (const [suffix, colors, quality] of [["", layer.colors.map((color) => color.map((value) => Math.pow(clamp(value), 1 / 1.35))), "82"], ["-normal", createNormals(layer), "86"]]) {
		const pngPath = join(temporaryDirectory, name + suffix + ".png");
		const outputPath = join(outputDirectory, "terrain-" + name + suffix + ".webp");
		writeFileSync(pngPath, encodePng(colors));
		execFileSync("cwebp", ["-quiet", "-q", quality, "-m", "6", "-sharp_yuv", pngPath, "-o", outputPath]);
		console.log("built:", outputPath);
	}
}
rmSync(temporaryDirectory, { recursive: true });
