//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { TERRAIN_LAYER_TEXTURE_NAME_LIST } from "../../src/graphics3d/scene3ddocument.js";
import { TerrainData } from "../../src/graphics3d/terraindata.js";
import { readList, readTexturePath } from "./scenedata.js";
import dirtNormalPicture from "./scenes/terrain-dirt-normal.webp";
import dirtPicture from "./scenes/terrain-dirt.webp";
import grassNormalPicture from "./scenes/terrain-grass-normal.webp";
import grassPicture from "./scenes/terrain-grass.webp";
import rockNormalPicture from "./scenes/terrain-rock-normal.webp";
import rockPicture from "./scenes/terrain-rock.webp";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
export const TERRAIN_LAYER_LIMIT = 16;
export const TERRAIN_RESOLUTION_LIST = [129, 257, 513, 1025];
export const TERRAIN_SIZE_RANGE = [8, 4096]; // 미터.
export const TERRAIN_FILE_NAME = "terrain.terrain";
const PICTURE_TABLE = { // 파일 이름 → 그림의 주소. (buildterrainlayers.mjs 가 짓는다)
	"terrain-grass.webp": grassPicture, "terrain-grass-normal.webp": grassNormalPicture,
	"terrain-dirt.webp": dirtPicture, "terrain-dirt-normal.webp": dirtNormalPicture,
	"terrain-rock.webp": rockPicture, "terrain-rock-normal.webp": rockNormalPicture,
};
// 더하기에서 고르는 레이어. (글 이름은 "terrainLayer.이름")
const LAYER_PRESET_TABLE = {
	grass: { tileSize: 4, roughness: 0.95, baseColorTexture: "terrain-grass.webp", normalTexture: "terrain-grass-normal.webp" },
	dirt: { tileSize: 4, roughness: 0.95, baseColorTexture: "terrain-dirt.webp", normalTexture: "terrain-dirt-normal.webp" },
	rock: { tileSize: 10, roughness: 0.9, baseColorTexture: "terrain-rock.webp", normalTexture: "terrain-rock-normal.webp" },
	sand: { tileSize: 5, color: [0.56, 0.42, 0.25], roughness: 0.95, normalScale: 0.4, normalTexture: "terrain-dirt-normal.webp" },
	snow: { tileSize: 6, color: [0.82, 0.87, 0.93], roughness: 0.7, normalScale: 0.3, normalTexture: "terrain-dirt-normal.webp" },
	plain: { color: [0.5, 0.5, 0.5] },
};
export const LAYER_PRESET_LIST = System.Object.keys(LAYER_PRESET_TABLE);
const FIRST_LAYER_LIST = ["grass", "dirt", "rock"];
const TEMPLATE_SIZE = 240; // 지형이 있는 시작 틀.
const TEMPLATE_RESOLUTION = 257;
const TEMPLATE_PATH_WIDTH = 2.6;
const bundledFileTable = new System.Map(); // 한 번 지은 바이트. (같은 파일이면 늘 같은 배열)
let templateTerrain = null;


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 도구에 든 파일 읽기. (레이어 그림과 시작 틀의 지형, 아니면 null)
//==============================================================================
/**
 * @param { string } path - 씬 파일에 적힌 경로.
 * @returns { Uint8Array | null } 파일의 바이트.
 */
export function readBundledTerrainFile(path) {
	if (!bundledFileTable.has(path)) {
		if (PICTURE_TABLE[path] !== undefined) {
			const text = System.atob(PICTURE_TABLE[path].slice(PICTURE_TABLE[path].indexOf(",") + 1));
			bundledFileTable.set(path, System.Uint8Array.from(text, (letter) => letter.charCodeAt(0)));
		}
		else if (path === TERRAIN_FILE_NAME) {
			bundledFileTable.set(path, readTemplateTerrain().writeBytes());
		}
	}
	const bytes = bundledFileTable.get(path);
	return bytes !== undefined ? bytes : null;
}

//==============================================================================
// 레이어 하나와 그 그림 파일. (그림은 문서에 넣을 경로로 바꿔 적는다)
//==============================================================================
/**
 * @param { string } presetName - LAYER_PRESET_LIST 의 이름.
 * @param { Array<object> } usedLayerList - 이미 있는 레이어. (이름이 겹치지 않게)
 * @param { Function } makeFilePath - (경로, 바이트) => 겹치지 않는 경로.
 * @returns { { layer: object, fileList: Array<object> } } 레이어와 함께 넣을 파일. ({ path, bytes })
 */
export function createTerrainLayer(presetName, usedLayerList, makeFilePath) {
	const layer = { name: makeLayerName(presetName, usedLayerList), ...LAYER_PRESET_TABLE[presetName] };
	const fileList = [];
	for (const textureName of TERRAIN_LAYER_TEXTURE_NAME_LIST) {
		if (layer[textureName] !== undefined) {
			const bytes = readBundledTerrainFile(layer[textureName]);
			layer[textureName] = makeFilePath(layer[textureName], bytes);
			fileList.push({ path: layer[textureName], bytes: bytes });
		}
	}
	return { layer: layer, fileList: fileList };
}

export function makeLayerName(name, usedLayerList) {
	const usedNameSet = new System.Set(usedLayerList.map((layer) => layer.name));
	let madeName = name;
	for (let number = 2; usedNameSet.has(madeName); ++number) {
		madeName = `${name}${number}`;
	}
	return madeName;
}

//==============================================================================
// 새 지형의 레이어 셋과 그림. (풀, 흙, 바위)
//==============================================================================
export function createFirstLayers(makeFilePath) {
	const entryList = FIRST_LAYER_LIST.map((name) => createTerrainLayer(name, [], makeFilePath));
	return { layers: entryList.map((entry) => entry.layer), fileList: entryList.flatMap((entry) => entry.fileList) };
}

//==============================================================================
// 화면에 보일 레이어들. (지형 파일에만 있는 레이어는 빈 레이어로 채운다)
//==============================================================================
export function readLayerList(object, terrainData) {
	const layers = readList(object.terrain, "layers");
	const layerCount = System.Math.max(layers.length, terrainData !== null ? terrainData.getLayerCount() : 0);
	return System.Array.from({ length: layerCount }, (item, index) => layers[index] !== undefined ? layers[index] : {});
}

export function readLayerTexturePath(layer, textureName) {
	return layer[textureName] !== undefined && layer[textureName] !== null ? readTexturePath(layer[textureName]) : null;
}

//==============================================================================
// 지형이 있는 시작 틀의 땅. (가운데는 완만하고 둘레로 갈수록 솟는 언덕, 굽은 흙길, 가파른 곳은 바위, 한 번 지은 것을 담아 두니 고치지 않는다)
//==============================================================================
export function readTemplateTerrain() {
	if (templateTerrain === null) {
		templateTerrain = createTemplateTerrain();
	}
	return templateTerrain;
}

function createTemplateTerrain() {
	const terrainData = TerrainData.create({ resolution: TEMPLATE_RESOLUTION, width: TEMPLATE_SIZE, depth: TEMPLATE_SIZE, layerCount: FIRST_LAYER_LIST.length });
	const heights = terrainData.getHeights();
	const cellSize = terrainData.getCellWidth();
	for (let row = 0; row < TEMPLATE_RESOLUTION; ++row) {
		for (let column = 0; column < TEMPLATE_RESOLUTION; ++column) {
			heights[row * TEMPLATE_RESOLUTION + column] = readTemplateHeight(column * cellSize - TEMPLATE_SIZE / 2, row * cellSize - TEMPLATE_SIZE / 2);
		}
	}
	const weights = terrainData.getWeights();
	const weightResolution = terrainData.getWeightResolution();
	const texelSize = TEMPLATE_SIZE / weightResolution;
	for (let row = 0; row < weightResolution; ++row) {
		for (let column = 0; column < weightResolution; ++column) {
			const [x, z] = [(column + 0.5) * texelSize, (row + 0.5) * texelSize];
			const [centerX, centerZ] = [x - TEMPLATE_SIZE / 2, z - TEMPLATE_SIZE / 2];
			const edgeNoise = readFractalNoise(centerX / 5, centerZ / 5, 3) - 0.5;
			const rock = smoothStep(0.5, 0.72, terrainData.readSlope(x, z) + edgeNoise * 0.35);
			const path = 1 - smoothStep(TEMPLATE_PATH_WIDTH * 0.55, TEMPLATE_PATH_WIDTH, System.Math.abs(readPathDistance(centerX, centerZ)) + edgeNoise * 1.8);
			const patch = smoothStep(0.62, 0.78, readFractalNoise(centerX / 17 + 40, centerZ / 17, 4)) * 0.55;
			const rockWeight = System.Math.round(rock * 255);
			const dirtWeight = System.Math.round(System.Math.max(path, patch) * (255 - rockWeight));
			const offset = (row * weightResolution + column) * 4;
			weights[offset] = 255 - rockWeight - dirtWeight;
			weights[offset + 1] = dirtWeight;
			weights[offset + 2] = rockWeight;
		}
	}
	return terrainData;
}

function readTemplateHeight(x, z) {
	const distance = System.Math.hypot(x, z);
	const rise = smoothStep(18, 112, distance);
	const hill = readFractalNoise(x / 46 + 11, z / 46 + 5, 5);
	const ridge = 1 - System.Math.abs(readFractalNoise(x / 62 + 3, z / 62 + 31, 4) * 2 - 1);
	const height = (hill - 0.42) * (3.5 + rise * 20) + rise * rise * (ridge * ridge * 30 + 2);
	// 길은 둘레 땅을 깎아 완만하게 지난다.
	const valley = 1 - smoothStep(TEMPLATE_PATH_WIDTH, TEMPLATE_PATH_WIDTH * 5.5, System.Math.abs(readPathDistance(x, z)));
	const pathHeight = (readFractalNoise(z / 60 + 7, 2, 2) - 0.5) * 5 + rise * 3;
	return System.Math.round((height + (pathHeight - height) * valley * 0.94) * 1000) / 1000;
}

//==============================================================================
// 길에서 옆으로 떨어진 거리. (z 를 따라 굽어 가는 길)
//==============================================================================
function readPathDistance(x, z) {
	const slope = System.Math.cos(z / 21) * 9 / 21 + System.Math.cos(z / 47 + 1) * 13 / 47;
	return (x - System.Math.sin(z / 21) * 9 - (System.Math.sin(z / 47 + 1) - System.Math.sin(1)) * 13) / System.Math.sqrt(1 + slope * slope);
}

function smoothStep(from, to, value) {
	const ratio = System.Math.min(System.Math.max((value - from) / (to - from), 0), 1);
	return ratio * ratio * (3 - 2 * ratio);
}

//==============================================================================
// 여러 겹의 부드러운 무늬. (0 ~ 1)
//==============================================================================
function readFractalNoise(x, y, octaveCount) {
	let total = 0;
	let amplitude = 0.5;
	let sum = 0;
	for (let octave = 0; octave < octaveCount; ++octave) {
		const scale = 1 << octave;
		total += readSmoothNoise(x * scale + octave * 17, y * scale + octave * 29) * amplitude;
		sum += amplitude;
		amplitude *= 0.5;
	}
	return total / sum;
}

function readSmoothNoise(x, y) {
	const [column, row] = [System.Math.floor(x), System.Math.floor(y)];
	const [ratioX, ratioY] = [smoothStep(0, 1, x - column), smoothStep(0, 1, y - row)];
	const top = readLattice(column, row) * (1 - ratioX) + readLattice(column + 1, row) * ratioX;
	const bottom = readLattice(column, row + 1) * (1 - ratioX) + readLattice(column + 1, row + 1) * ratioX;
	return top * (1 - ratioY) + bottom * ratioY;
}

function readLattice(column, row) {
	let value = System.Math.imul(column, 374761393) + System.Math.imul(row, 668265263) | 0;
	value = System.Math.imul(value ^ (value >>> 13), 1274126177);
	return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}
