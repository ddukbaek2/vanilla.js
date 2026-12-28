//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { FoliageData, readRandom } from "../../src/graphics3d/foliagedata.js";
import { readList } from "./scenedata.js";
import { readTemplateTerrain } from "./terrainassets.js";
import broadleafPicture from "./scenes/foliage-broadleaf.png";
import coniferPicture from "./scenes/foliage-conifer.png";
import daisyPicture from "./scenes/foliage-daisy.webp";
import poppyPicture from "./scenes/foliage-poppy.webp";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
export const FOLIAGE_FILE_NAME = "foliage.foliage";
export const FOLIAGE_TYPE_LIMIT = 256;
export const FOLIAGE_WIND = System.Object.freeze({ direction: 0.6, strength: 0.25, speed: 1 });
const FULL_TURN = System.Math.PI * 2;
const DEGREE = System.Math.PI / 180;
const BARK_TOP = 7 / 8; // 나무 그림에서 껍질이 시작하는 자리. (buildfoliage.mjs)
const LEAF_BOTTOM = 0.86;
const PICTURE_TABLE = { "foliage-daisy.webp": daisyPicture, "foliage-poppy.webp": poppyPicture }; // 파일 이름 → 그림의 주소. (buildfoliage.mjs 가 짓는다)
const MODEL_TABLE = { // 파일 이름 → 모형 짓기. (단계마다 하나, 뒤의 것일수록 성기다)
	"broadleaf.glb": () => writeGlb("broadleaf", createBroadleafArrays(0), broadleafPicture),
	"broadleaf-far.glb": () => writeGlb("broadleaf-far", createBroadleafArrays(1), broadleafPicture),
	"conifer.glb": () => writeGlb("conifer", createConiferArrays(0), coniferPicture),
	"conifer-far.glb": () => writeGlb("conifer-far", createConiferArrays(1), coniferPicture),
	"bush.glb": () => writeGlb("bush", createBushArrays(0), broadleafPicture),
	"bush-far.glb": () => writeGlb("bush-far", createBushArrays(1), broadleafPicture),
	"rock.glb": () => writeGlb("rock", createRockArrays(), null),
};
const MATERIAL_TABLE = {
	daisy: { type: "lit", baseColorTexture: "foliage-daisy.webp", roughnessFactor: 0.9, alphaCutoff: 0.4 },
	poppy: { type: "lit", baseColorTexture: "foliage-poppy.webp", roughnessFactor: 0.9, alphaCutoff: 0.4 },
};
const FLOWER_LEVEL = { type: "crossPlane", width: 0.5, height: 0.5, planeCount: 2, segmentCount: 2 };
const FLOWER_VALUES = { density: 0.7, minimumScale: 0.75, maximumScale: 1.2, heightVariation: 0.15, maximumSlope: 35 * DEGREE, surfaceAlign: 0.4, windInfluence: 0.8, shadowDistance: 0, isDensityScaled: true };
const TREE_VALUES = { shadowDistance: 90, windInfluence: 0.12, verticalOffset: -0.08 };
// 더하기에서 고르는 종류. (글 이름은 "foliageType.이름", levels 는 씬 파일의 단계, distances 는 단계의 끝 거리, values 는 심는 값, collider 는 충돌)
const TYPE_PRESET_TABLE = {
	grass: {
		levels: [{ mesh: { type: "grassTuft", height: 0.38, bladeCount: 16, bladeWidth: 0.024, radius: 0.24, bend: 0.45, segmentCount: 2, rootColor: "#3e5424", tipColor: "#7f9a4a" } }, { mesh: { type: "grassTuft", height: 0.38, bladeCount: 6, bladeWidth: 0.055, radius: 0.24, bend: 0.4, segmentCount: 1, rootColor: "#3e5424", tipColor: "#7f9a4a" } }, { mesh: { type: "grassTuft", height: 0.38, bladeCount: 3, bladeWidth: 0.11, radius: 0.22, bend: 0.4, segmentCount: 1, rootColor: "#3e5424", tipColor: "#7f9a4a" } }],
		distances: [16, 45, 130],
		values: { density: 5, minimumScale: 0.75, maximumScale: 1.35, heightVariation: 0.2, maximumSlope: 38 * DEGREE, surfaceAlign: 0.5, windInfluence: 1, shadowDistance: 12, isDensityScaled: true, minimumTint: [0.8, 0.86, 0.75], maximumTint: [1, 1, 0.9] },
	},
	tallGrass: {
		levels: [{ mesh: { type: "grassTuft", height: 0.9, bladeCount: 14, bladeWidth: 0.026, radius: 0.2, bend: 0.35, segmentCount: 3, rootColor: "#4d5a28", tipColor: "#c0ae6c", seed: 4 } }, { mesh: { type: "grassTuft", height: 0.9, bladeCount: 6, bladeWidth: 0.05, radius: 0.2, bend: 0.3, segmentCount: 1, rootColor: "#4d5a28", tipColor: "#c0ae6c", seed: 4 } }, { mesh: { type: "grassTuft", height: 0.9, bladeCount: 3, bladeWidth: 0.1, radius: 0.18, bend: 0.3, segmentCount: 1, rootColor: "#4d5a28", tipColor: "#c0ae6c", seed: 4 } }],
		distances: [22, 60, 160],
		values: { density: 1.6, minimumScale: 0.7, maximumScale: 1.3, heightVariation: 0.2, maximumSlope: 38 * DEGREE, surfaceAlign: 0.3, windInfluence: 1.1, shadowDistance: 20, isDensityScaled: true, minimumTint: [0.85, 0.85, 0.8] },
	},
	daisy: { levels: [{ mesh: FLOWER_LEVEL, material: "daisy" }], distances: [90], values: FLOWER_VALUES },
	poppy: { levels: [{ mesh: FLOWER_LEVEL, material: "poppy" }], distances: [90], values: { ...FLOWER_VALUES, density: 0.5 } },
	bush: { levels: [{ model: "bush.glb" }, { model: "bush-far.glb" }], distances: [36, 130], values: { density: 0.08, minimumSpacing: 1.4, minimumScale: 0.7, maximumScale: 1.3, heightVariation: 0.12, maximumSlope: 35 * DEGREE, surfaceAlign: 0.3, windInfluence: 0.2, shadowDistance: 45, verticalOffset: -0.05, minimumTint: [0.8, 0.85, 0.75] } },
	broadleaf: { collider: { type: "capsule", center: [0.05, 1.4, 0], radius: 0.18, height: 3.4 }, levels: [{ model: "broadleaf.glb" }, { model: "broadleaf-far.glb" }], distances: [45, 400], values: { ...TREE_VALUES, density: 0.03, minimumSpacing: 5, minimumScale: 0.8, maximumScale: 1.35, heightVariation: 0.1, maximumSlope: 30 * DEGREE, minimumTint: [0.8, 0.85, 0.72], maximumTint: [1, 1, 0.9] } },
	conifer: { collider: { type: "capsule", center: [0, 3, 0], radius: 0.15, height: 6.6 }, levels: [{ model: "conifer.glb" }, { model: "conifer-far.glb" }], distances: [45, 400], values: { ...TREE_VALUES, density: 0.05, minimumSpacing: 3.6, minimumScale: 0.7, maximumScale: 1.4, heightVariation: 0.12, maximumSlope: 38 * DEGREE, minimumTint: [0.8, 0.85, 0.82] } },
	rock: { collider: { type: "sphere", center: [0, 0.2, 0], radius: 0.65 }, levels: [{ model: "rock.glb" }], distances: [160], values: { density: 0.012, minimumSpacing: 2, minimumScale: 0.35, maximumScale: 1.5, heightVariation: 0.25, surfaceAlign: 0.8, shadowDistance: 60, verticalOffset: -0.12, minimumTint: [0.8, 0.8, 0.8] } },
};
export const FOLIAGE_PRESET_LIST = System.Object.keys(TYPE_PRESET_TABLE);
export const FIRST_FOLIAGE_PRESET_LIST = ["grass", "daisy", "bush", "broadleaf", "conifer", "rock"];
const MODEL_LEVEL_VALUES = { density: 0.02, minimumSpacing: 2, minimumScale: 0.8, maximumScale: 1.2, maximumSlope: 40 * DEGREE, shadowDistance: 60 }; // 끌어다 놓은 모형.
const bundledFileTable = new System.Map(); // 한 번 지은 바이트. (같은 파일이면 늘 같은 배열)


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 도구에 든 파일 읽기. (내장 나무와 꽃 그림, 시작 틀에 심은 것, 아니면 null)
//==============================================================================
/**
 * @param { string } path - 씬 파일에 적힌 경로.
 * @returns { Uint8Array | null } 파일의 바이트.
 */
export function readBundledFoliageFile(path) {
	if (!bundledFileTable.has(path)) {
		if (PICTURE_TABLE[path] !== undefined) {
			bundledFileTable.set(path, readPictureBytes(PICTURE_TABLE[path]));
		}
		else if (MODEL_TABLE[path] !== undefined) {
			bundledFileTable.set(path, MODEL_TABLE[path]());
		}
		else if (path === FOLIAGE_FILE_NAME) {
			bundledFileTable.set(path, createTemplateFoliage().writeBytes());
		}
	}
	const bytes = bundledFileTable.get(path);
	return bytes !== undefined ? bytes : null;
}

function readPictureBytes(address) {
	return System.Uint8Array.from(System.atob(address.slice(address.indexOf(",") + 1)), (letter) => letter.charCodeAt(0));
}

//==============================================================================
// 내장 종류 하나. (심는 값, 씬 파일의 단계, 함께 넣을 파일과 재질)
//==============================================================================
/**
 * @param { string } presetName - FOLIAGE_PRESET_LIST 의 이름.
 * @param { Array<string> } usedNameList - 이미 있는 종류의 이름. (겹치지 않게)
 * @param { Function } makeFilePath - (경로, 바이트) => 겹치지 않는 경로.
 * @param { Function } makeMaterialName - (재질) => 이름. (같은 재질이 이미 있으면 그 이름)
 * @returns { { settings: object, levels: Array<object>, fileList: Array<object> } } 종류와 함께 넣을 파일. ({ path, bytes })
 */
export function createFoliageType(presetName, usedNameList, makeFilePath, makeMaterialName) {
	const preset = TYPE_PRESET_TABLE[presetName];
	const fileList = [];
	const addFile = (path) => {
		const bytes = readBundledFoliageFile(path);
		const madePath = makeFilePath(path, bytes);
		fileList.push({ path: madePath, bytes: bytes });
		return madePath;
	};
	const levels = preset.levels.map((level) => {
		const result = level.model !== undefined ? { model: addFile(level.model) } : { mesh: { ...level.mesh } };
		if (level.material !== undefined) {
			const material = MATERIAL_TABLE[level.material];
			result.material = makeMaterialName({ name: level.material, ...material, baseColorTexture: addFile(material.baseColorTexture) });
		}
		return result;
	});
	const settings = { name: makeTypeName(presetName, usedNameList), levels: levels.map((level, index) => ({ source: level.model !== undefined ? level.model : "", endDistance: preset.distances[index] })), ...preset.values };
	return { settings: settings, levels: levels, fileList: fileList, ...(preset.collider !== undefined ? { collider: { ...preset.collider } } : {}) };
}

//==============================================================================
// 모형 파일로 짓는 종류. (치수를 알면 크기에 맞춰 사이와 거리를 정한다)
//==============================================================================
/**
 * @param { Array<string> } pathList - 단계의 모형 파일들.
 * @param { Array<string> } usedNameList - 이미 있는 종류의 이름.
 * @param { number } modelSize - 모형의 가장 긴 변. (파일의 단위)
 * @param { number } scale - 심을 때 곱할 배율. (센티미터로 지은 모형을 물체로 놓을 때와 같은 배율, 1 은 그대로)
 * @returns { { settings: object, levels: Array<object>, fileList: Array<object> } } 종류.
 */
export function createModelFoliageType(pathList, usedNameList, modelSize, scale) {
	const size = modelSize * scale;
	const name = pathList[0].slice(pathList[0].lastIndexOf("/") + 1).replace(/\.[^.]+$/, "").replace(/[-_ ]?lod\s*0$/i, "");
	const spacing = System.Math.round(System.Math.min(System.Math.max(size * 0.8, 0.1), 50) * 10) / 10;
	const reach = System.Math.min(System.Math.max(System.Math.round(size * 50 / 10) * 10, 40), 500);
	const settings = {
		...MODEL_LEVEL_VALUES, name: makeTypeName(name !== "" ? name : "model", usedNameList), minimumSpacing: spacing, density: System.Number(System.Math.min(0.25 / (spacing * spacing), 5).toPrecision(2)),
		minimumScale: MODEL_LEVEL_VALUES.minimumScale * scale, maximumScale: MODEL_LEVEL_VALUES.maximumScale * scale,
		levels: pathList.map((path, index) => ({ source: path, endDistance: System.Math.round(reach * System.Math.pow(0.4, pathList.length - 1 - index)) })),
	};
	return { settings: settings, levels: pathList.map((path) => ({ model: path })), fileList: [] };
}

function makeTypeName(name, usedNameList) {
	let madeName = name;
	for (let number = 2; usedNameList.includes(madeName); ++number) {
		madeName = `${name}${number}`;
	}
	return madeName;
}

//==============================================================================
// 화면에 보일 종류들. (자료의 심는 값과 씬 파일의 단계를 짝지은 것, 한쪽에만 있으면 null 과 빈 목록)
//==============================================================================
export function readTypeList(object, foliageData) {
	const types = readList(object.foliage, "types");
	const typeCount = System.Math.max(types.length, foliageData !== null ? foliageData.getTypeCount() : 0);
	return System.Array.from({ length: typeCount }, (item, index) => ({ settings: foliageData !== null ? foliageData.getType(index) : null, levels: types[index] !== undefined ? readList(types[index], "levels") : [] }));
}

//==============================================================================
// 지형이 있는 시작 틀에 심은 것. (길 옆의 풀과 꽃, 언덕의 숲, 가파른 곳의 바위. terrain.scene3d.json 의 종류와 같은 차례)
//==============================================================================
function createTemplateFoliage() {
	const terrainData = readTemplateTerrain();
	const foliageData = FoliageData.create();
	FIRST_FOLIAGE_PRESET_LIST.forEach((name) => foliageData.addType(createFoliageType(name, [], (path) => path, (material) => material.name).settings));
	const [grass, daisy, bush, broadleaf, conifer, rock] = FIRST_FOLIAGE_PRESET_LIST.map((name) => FIRST_FOLIAGE_PRESET_LIST.indexOf(name));
	const center = terrainData.getWidth() / 2;
	const layerTable = { [grass]: 0, [daisy]: 0, [bush]: 0, [broadleaf]: 0, [conifer]: 0 };
	System.Object.keys(layerTable).forEach((typeIndex) => foliageData.setType(System.Number(typeIndex), { layerIndex: layerTable[typeIndex], minimumLayerWeight: 0.7 }));
	let seed = 1;
	const scatter = (typeIndex, x, z, radius, strength, falloff = 0.5) => {
		seed += 1;
		foliageData.scatter(typeIndex, { x: center + x, z: center + z, radius: radius, strength: strength, falloff: falloff, seed: seed }, terrainData);
	};
	// 숲은 둘레의 언덕에 무리 지어, 넓은잎나무는 길 가까이에 몇 그루.
	for (let index = 0; index < 34; ++index) {
		const angle = index * 2.399963;
		const distance = 34 + 74 * System.Math.sqrt((index + 0.5) / 34);
		scatter(conifer, System.Math.cos(angle) * distance, System.Math.sin(angle) * distance, 12 + readRandom(7, index, 0) * 8, 0.34);
	}
	for (const [x, z, radius] of [[-17, 8, 7], [19, 18, 8], [-24, 32, 9], [26, -14, 9], [-30, -20, 10], [9, -34, 8], [40, 38, 9]]) {
		scatter(broadleaf, x, z, radius, 0.4, 0.3);
		scatter(bush, x, z, radius * 1.3, 0.4);
	}
	for (let index = 0; index < 16; ++index) {
		const angle = index * 2.399963 + 1;
		const distance = 60 * System.Math.sqrt((index + 0.5) / 16);
		scatter(bush, System.Math.cos(angle) * distance, System.Math.sin(angle) * distance, 9, 0.18);
		scatter(rock, System.Math.cos(angle + 0.6) * distance, System.Math.sin(angle + 0.6) * distance, 10, 0.5);
		scatter(daisy, System.Math.cos(angle + 0.3) * distance * 0.7, System.Math.sin(angle + 0.3) * distance * 0.7, 4 + readRandom(8, index, 0) * 4, 1, 0.9);
	}
	scatter(grass, 2, 22, 34, 0.75, 0.7);
	return foliageData;
}

//==============================================================================
// 세모를 모으는 자리. (그림의 자리, 노멀, 어두운 몫까지, 조각은 늘 앞뒤로 두 번 넣어 뒤에서 봐도 노멀이 뒤집히지 않는다)
//==============================================================================
class ShapeWriter {
	constructor() {
		this.positions = [];
		this.normals = [];
		this.uvs = [];
		this.colors = [];
		this.indices = [];
	}

	addVertex(position, normal, uv, shade) {
		const length = System.Math.hypot(...normal);
		this.positions.push(...position);
		this.normals.push(...normal.map((value) => value / length));
		this.uvs.push(...uv);
		this.colors.push(shade, shade, shade);
		return this.positions.length / 3 - 1;
	}

	//==============================================================================
	// 네모 조각. (가운데와 두 축, 노멀은 readNormal 이 자리마다 고른다)
	//==============================================================================
	addCard(center, sideAxis, upAxis, [left, top, right, bottom], readNormal, readShade) {
		const firstIndex = this.positions.length / 3;
		for (const [x, y, u, v] of [[-1, -1, left, bottom], [1, -1, right, bottom], [1, 1, right, top], [-1, 1, left, top]]) {
			const position = center.map((value, axis) => value + sideAxis[axis] * x + upAxis[axis] * y);
			this.addVertex(position, readNormal(position), [u, v], readShade(position));
		}
		for (const order of [[0, 1, 2, 0, 2, 3], [0, 2, 1, 0, 3, 2]]) {
			this.indices.push(...order.map((index) => firstIndex + index));
		}
	}

	//==============================================================================
	// 굽은 기둥. (줄기와 가지, 마디마다 { point, radius }, 껍질 그림을 두른다)
	//==============================================================================
	addTube(nodeList, sideCount, shadeRange) {
		const firstIndex = this.positions.length / 3;
		nodeList.forEach(({ point, radius }, nodeIndex) => {
			const next = nodeList[System.Math.min(nodeIndex + 1, nodeList.length - 1)].point;
			const previous = nodeList[System.Math.max(nodeIndex - 1, 0)].point;
			const along = normalizeList(next.map((value, axis) => value - previous[axis]));
			const side = normalizeList(crossList(along, System.Math.abs(along[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]));
			const other = crossList(side, along);
			const ratio = nodeIndex / (nodeList.length - 1);
			for (let index = 0; index <= sideCount; ++index) {
				const angle = index / sideCount * FULL_TURN;
				const normal = side.map((value, axis) => value * System.Math.cos(angle) + other[axis] * System.Math.sin(angle));
				this.addVertex(point.map((value, axis) => value + normal[axis] * radius), normal, [index / sideCount, BARK_TOP + 0.02 + (1 - BARK_TOP - 0.03) * (nodeIndex % 2)], shadeRange[0] + (shadeRange[1] - shadeRange[0]) * ratio);
			}
		});
		for (let node = 0; node < nodeList.length - 1; ++node) {
			for (let index = 0; index < sideCount; ++index) {
				const corner = firstIndex + node * (sideCount + 1) + index;
				this.indices.push(corner, corner + 1, corner + sideCount + 1, corner + 1, corner + sideCount + 2, corner + sideCount + 1);
			}
		}
	}
}

function crossList(first, second) {
	return [first[1] * second[2] - first[2] * second[1], first[2] * second[0] - first[0] * second[2], first[0] * second[1] - first[1] * second[0]];
}

function normalizeList(values) {
	const length = System.Math.hypot(...values);
	return length > 0 ? values.map((value) => value / length) : [0, 1, 0];
}

//==============================================================================
// 잎 뭉치로 채운 덩이. (둥근 덩이마다 겉에 가까운 자리에 조각을 놓고, 노멀은 나무의 가운데에서 바깥으로, 속과 아래는 어둡게)
//==============================================================================
function addCanopy(writer, blobList, cardCount, cardSize, center, extent, seed) {
	const totalVolume = blobList.reduce((sum, blob) => sum + blob.radius * blob.radius, 0);
	let counter = 0;
	for (const blob of blobList) {
		const count = System.Math.max(System.Math.round(cardCount * blob.radius * blob.radius / totalVolume), 1);
		for (let index = 0; index < count; ++index) {
			counter += 1;
			const random = (number) => readRandom(seed, counter, number);
			// 덩이의 겉에 고르게. (피보나치 자리에 조금씩 흔들림)
			const height = 1 - (index + 0.5) / count * 1.75;
			const angle = index * 2.399963 + random(0);
			const ring = System.Math.sqrt(System.Math.max(1 - height * height, 0));
			const outward = [System.Math.cos(angle) * ring, height, System.Math.sin(angle) * ring];
			const distance = blob.radius * (0.62 + random(1) * 0.3);
			const position = blob.center.map((value, axis) => value + outward[axis] * distance);
			const facing = normalizeList(outward.map((value) => value + (random(2 + value) - 0.5) * 0.9));
			const turn = random(5) * FULL_TURN;
			const flat = normalizeList(crossList(facing, System.Math.abs(facing[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]));
			const upright = crossList(flat, facing);
			const size = cardSize * (0.8 + random(6) * 0.45) * 0.5;
			const sideAxis = flat.map((value, axis) => (value * System.Math.cos(turn) + upright[axis] * System.Math.sin(turn)) * size);
			const upAxis = flat.map((value, axis) => (value * -System.Math.sin(turn) + upright[axis] * System.Math.cos(turn)) * size);
			const readNormal = (point) => [0, 1, 2].map((axis) => (point[axis] - center[axis]) / extent[axis] + outward[axis] * 0.35 + (axis === 1 ? 0.25 : 0));
			const readShade = (point) => {
				const reach = System.Math.hypot(...[0, 1, 2].map((axis) => (point[axis] - center[axis]) / extent[axis]));
				return System.Math.min(System.Math.max(0.3 + reach * 0.5 + (point[1] - center[1]) / extent[1] * 0.18, 0.28), 1);
			};
			writer.addCard(position, sideAxis, upAxis, [0.04, 0.02, 0.96, LEAF_BOTTOM], readNormal, readShade);
		}
	}
}

//==============================================================================
// 넓은잎나무. (키 6.5 미터쯤, 굽은 줄기와 가지 셋, 잎 덩이 여섯)
//==============================================================================
function createBroadleafArrays(detail) {
	const writer = new ShapeWriter();
	const top = [0.12, 3.1, -0.08];
	const trunk = [{ point: [0, -0.3, 0], radius: 0.3 }, { point: [0.02, 0.35, 0], radius: 0.19 }, { point: [0.1, 1.7, 0.05], radius: 0.15 }, { point: top, radius: 0.1 }];
	writer.addTube(detail === 0 ? trunk : [trunk[0], trunk[3]], detail === 0 ? 7 : 4, [0.8, 0.45]);
	const blobList = [
		{ center: [0.1, 4.6, -0.1], radius: 1.55 }, { center: [1.25, 3.75, 0.25], radius: 1.15 }, { center: [-1.1, 3.85, 0.65], radius: 1.15 },
		{ center: [-0.35, 3.6, -1.25], radius: 1.1 }, { center: [0.45, 3.7, 1.2], radius: 1.05 }, { center: [0.25, 5.55, 0.1], radius: 0.95 },
	];
	if (detail === 0) {
		blobList.slice(1, 5).forEach((blob) => writer.addTube([{ point: [0.1, 1.9, 0.05], radius: 0.085 }, { point: blob.center.map((value, axis) => value * 0.6 + [0.1, 1.9, 0.05][axis] * 0.4), radius: 0.055 }, { point: blob.center, radius: 0.02 }], 4, [0.6, 0.4]));
	}
	addCanopy(writer, blobList, detail === 0 ? 100 : 30, detail === 0 ? 1.45 : 2.35, [0.1, 4.1, 0], [2.35, 2.5, 2.35], 11);
	return writer;
}

//==============================================================================
// 침엽수. (키 7 미터쯤, 층마다 둘러 나는 늘어진 가지)
//==============================================================================
function createConiferArrays(detail) {
	const writer = new ShapeWriter();
	const height = 7;
	writer.addTube([{ point: [0, -0.3, 0], radius: 0.22 }, { point: [0, 0.4, 0], radius: 0.15 }, { point: [0, height * 0.94, 0], radius: 0.02 }], detail === 0 ? 6 : 4, [0.7, 0.5]);
	const tierCount = detail === 0 ? 13 : 7;
	let counter = 0;
	for (let tier = 0; tier < tierCount; ++tier) {
		const ratio = tier / (tierCount - 1);
		const y = 0.95 + (height - 1.35) * System.Math.pow(ratio, 0.92);
		const reach = 1.85 * System.Math.pow(1 - ratio, 0.8) + 0.34;
		const branchCount = System.Math.max(System.Math.round((detail === 0 ? 8 : 5) * (1 - ratio * 0.45)), 3);
		for (let index = 0; index < branchCount; ++index) {
			counter += 1;
			const angle = index / branchCount * FULL_TURN + tier * 1.9 + readRandom(3, counter, 0) * 0.4;
			const length = reach * (0.86 + readRandom(3, counter, 1) * 0.28);
			const droop = 0.42 - ratio * 0.75 + readRandom(3, counter, 2) * 0.12;
			const outward = [System.Math.cos(angle), -droop, System.Math.sin(angle)];
			const side = [-System.Math.sin(angle), (readRandom(3, counter, 3) - 0.5) * 0.7, System.Math.cos(angle)];
			const halfWidth = length * (detail === 0 ? 0.46 : 0.62);
			writer.addCard([0, y, 0].map((value, axis) => value + outward[axis] * length * 0.5), outward.map((value) => value * length * 0.5), side.map((value) => value * halfWidth), [0.02, 0.02, 0.98, LEAF_BOTTOM],
				(point) => [point[0] * 0.9, 0.55 + ratio * 0.4, point[2] * 0.9], (point) => System.Math.min(0.32 + System.Math.hypot(point[0], point[2]) / (reach + 0.05) * 0.6 + ratio * 0.12, 1));
		}
	}
	return writer;
}

function createBushArrays(detail) {
	const writer = new ShapeWriter();
	addCanopy(writer, [{ center: [0, 0.5, 0], radius: 0.72 }, { center: [0.55, 0.36, 0.2], radius: 0.5 }, { center: [-0.45, 0.38, 0.35], radius: 0.52 }, { center: [-0.1, 0.36, -0.5], radius: 0.5 }], detail === 0 ? 40 : 14, detail === 0 ? 0.72 : 1.1, [0, 0.3, 0], [1.05, 0.95, 1.05], 23);
	return writer;
}

//==============================================================================
// 바위. (공을 여러 면으로 깎은 덩이, 면마다 노멀 하나)
//==============================================================================
function createRockArrays() {
	const writer = new ShapeWriter();
	const planeList = System.Array.from({ length: 17 }, (item, index) => {
		const height = 1 - (index + 0.5) / 17 * 2;
		const angle = index * 2.399963;
		const ring = System.Math.sqrt(1 - height * height);
		return { normal: [System.Math.cos(angle) * ring, height, System.Math.sin(angle) * ring], distance: 0.62 + readRandom(31, index, 0) * 0.3 };
	});
	const shape = (direction) => {
		const reach = planeList.reduce((nearest, plane) => {
			const facing = direction[0] * plane.normal[0] + direction[1] * plane.normal[1] + direction[2] * plane.normal[2];
			return facing > 0.05 ? System.Math.min(nearest, plane.distance / facing) : nearest;
		}, 1.05);
		return [direction[0] * reach * 0.95, direction[1] * reach * 0.68 + 0.3, direction[2] * reach * 0.8];
	};
	const sideCount = 14;
	const ringCount = 9;
	const point = (ring, side) => {
		const [polar, angle] = [ring / ringCount * System.Math.PI, side / sideCount * FULL_TURN];
		return shape([System.Math.sin(polar) * System.Math.cos(angle), System.Math.cos(polar), System.Math.sin(polar) * System.Math.sin(angle)]);
	};
	const addFace = (corners) => {
		const normal = crossList(corners[1].map((value, axis) => value - corners[0][axis]), corners[2].map((value, axis) => value - corners[0][axis]));
		if (System.Math.hypot(...normal) > 1e-7) {
			corners.forEach((corner) => writer.indices.push(writer.addVertex(corner, normal, [0, 0], System.Math.min(0.55 + corner[1] * 0.5, 1))));
		}
	};
	for (let ring = 0; ring < ringCount; ++ring) {
		for (let side = 0; side < sideCount; ++side) {
			const [first, second, third, fourth] = [point(ring, side), point(ring + 1, side), point(ring + 1, side + 1), point(ring, side + 1)];
			addFace([first, third, second]);
			addFace([first, fourth, third]);
		}
	}
	return writer;
}

//==============================================================================
// GLB 로 묶기. (그림은 안에 넣어 파일 하나로 어디서나 열린다)
//==============================================================================
function writeGlb(name, { positions, normals, uvs, colors, indices }, picture) {
	const chunkList = [];
	const bufferViews = [];
	let byteLength = 0;
	const addView = (bytes, target) => {
		const padded = new System.Uint8Array(bytes.byteLength + 3 & ~3);
		padded.set(new System.Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
		bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.byteLength, ...(target !== null ? { target: target } : {}) });
		chunkList.push(padded);
		byteLength += padded.byteLength;
		return bufferViews.length - 1;
	};
	const vertexCount = positions.length / 3;
	const minimum = [0, 1, 2].map((axis) => System.Math.min(...positions.filter((value, index) => index % 3 === axis)));
	const maximum = [0, 1, 2].map((axis) => System.Math.max(...positions.filter((value, index) => index % 3 === axis)));
	const colorBytes = new System.Uint8Array(vertexCount * 4).fill(255);
	for (let index = 0; index < vertexCount; ++index) {
		for (let channel = 0; channel < 3; ++channel) {
			colorBytes[index * 4 + channel] = System.Math.round(System.Math.pow(colors[index * 3 + channel], 1.6) * 255); // 파일의 꼭짓점 색은 선형이다.
		}
	}
	const accessors = [
		{ bufferView: addView(new System.Float32Array(positions), 34962), componentType: 5126, count: vertexCount, type: "VEC3", min: minimum.map(System.Math.fround), max: maximum.map(System.Math.fround) },
		{ bufferView: addView(new System.Float32Array(normals), 34962), componentType: 5126, count: vertexCount, type: "VEC3" },
		{ bufferView: addView(new System.Float32Array(uvs), 34962), componentType: 5126, count: vertexCount, type: "VEC2" },
		{ bufferView: addView(colorBytes, 34962), componentType: 5121, normalized: true, count: vertexCount, type: "VEC4" },
		{ bufferView: addView(new System.Uint16Array(indices), 34963), componentType: 5123, count: indices.length, type: "SCALAR" },
	];
	const material = { name: name, pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.9 } };
	const data = {
		asset: { version: "2.0", generator: "vanilla.js Scene Editor" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: name, mesh: 0 }],
		meshes: [{ name: name, primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, COLOR_0: 3 }, indices: 4, material: 0 }] }], materials: [material], accessors: accessors, bufferViews: bufferViews,
	};
	if (picture !== null) {
		data.images = [{ bufferView: addView(readPictureBytes(picture), null), mimeType: "image/png" }];
		data.textures = [{ source: 0 }];
		material.pbrMetallicRoughness.baseColorTexture = { index: 0 };
		material.alphaMode = "MASK";
		material.alphaCutoff = 0.4;
	}
	else {
		material.pbrMetallicRoughness.baseColorFactor = [0.42, 0.4, 0.37, 1];
	}
	data.buffers = [{ byteLength: byteLength }];
	const jsonBytes = new System.TextEncoder().encode(System.JSON.stringify(data));
	const jsonLength = jsonBytes.length + 3 & ~3;
	const bytes = new System.Uint8Array(28 + jsonLength + byteLength);
	const view = new System.DataView(bytes.buffer);
	[0x46546c67, 2, bytes.length, jsonLength, 0x4e4f534a].forEach((value, index) => view.setUint32(index * 4, value, true));
	bytes.fill(0x20, 20, 20 + jsonLength);
	bytes.set(jsonBytes, 20);
	view.setUint32(20 + jsonLength, byteLength, true);
	view.setUint32(24 + jsonLength, 0x004e4942, true);
	let offset = 28 + jsonLength;
	for (const chunk of chunkList) {
		bytes.set(chunk, offset);
		offset += chunk.length;
	}
	return bytes;
}

//==============================================================================
// 씬 파일에 적을 종류 하나. (그릴 단계와 충돌)
//==============================================================================
export function composeSceneType({ levels, collider }) {
	return collider !== undefined ? { levels: levels, collider: collider } : { levels: levels };
}
