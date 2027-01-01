//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { isSameSceneValue, joinScenePath, parseSceneText, readFoliageLevels, readFoliageTypes, readObjectMaterialNames, readScenePrefab, readTerrainLayers, SceneSection3D, TERRAIN_LAYER_TEXTURE_NAME_LIST } from "../../src/graphics3d/scene3ddocument.js";
import { composeMatrix, decomposeMatrix, IDENTITY_MATRIX, IDENTITY_QUATERNION, invertMatrix, multiplyMatrix, normalizeQuaternion, ONE_VECTOR, roundVector, ZERO_VECTOR } from "./scenemath.js";


//==============================================================================
// 씬 문서를 고치는 순수한 함수. (문서를 바꾸지 않고, 고친 가지만 새로 지은 문서를 돌려준다)
// - 고치지 않은 물체는 앞 문서와 같은 객체다. 그래서 무엇이 바뀌었는지 참조만 견줘 알고, 되돌리기는 앞 문서를 쥐고 있기만 하면 된다.
// - 경로는 칸 이름의 배열이다. 이름 있는 목록(objects, materials, cameras)의 칸은 { name } 으로, 그 밖의 목록은 번호로 가리킨다.
//   예: ["objects", { name: "wall" }, "drawOptions", "castsShadow"]
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
export const POSITION_DIGIT_COUNT = 4;
export const ROTATION_DIGIT_COUNT = 6;
const PRUNED_GROUP_SET = new System.Set(["drawOptions", "userData"]); // 비면 칸째 지우는 묶음. (빈 객체와 없는 것이 같은 뜻인 것만)
const INDEXED_FIND_COUNT = 8; // 한 목록에서 이만큼 넘게 찾으면 이름표를 만든다.

const nameIndexCache = new System.WeakMap(); // 이름 있는 목록 → { findCount, indexTable }.


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 경로 한 마디가 가리키는 열쇠.
// - 목록은 고칠 때마다 새로 지어지므로, 같은 목록을 여러 번 찾을 때만 이름표를 만들어 쓴다. (물체가 많은 씬에서 여럿을 고른 칸들이 저마다 처음부터 훑지 않게)
//==============================================================================
function readKey(container, part) {
	if (typeof part !== "object") {
		return part;
	}
	const cached = nameIndexCache.get(container);
	if (cached === undefined) {
		nameIndexCache.set(container, { findCount: 1, indexTable: null });
	}
	else if (cached.indexTable === null) {
		cached.findCount += 1;
		if (cached.findCount > INDEXED_FIND_COUNT) {
			cached.indexTable = new System.Map(container.map((item, index) => [item.name, index]));
		}
	}
	else {
		const index = cached.indexTable.get(part.name);
		if (index !== undefined && container[index] !== undefined && container[index].name === part.name) {
			return index;
		}
	}
	return container.findIndex((item) => item.name === part.name);
}

//==============================================================================
// 경로의 값 읽기.
//==============================================================================
/**
 * @param { object } data - 씬 문서.
 * @param { Array<string | number | object> } path - 경로.
 * @returns { any } 값. (없으면 undefined)
 */
export function readValue(data, path) {
	let value = data;
	for (const part of path) {
		if (value === undefined || value === null) {
			return undefined;
		}
		value = value[readKey(value, part)];
	}
	return value === null ? undefined : value;
}

//==============================================================================
// 경로의 값 쓰기. (없던 묶음은 짓고, undefined 면 칸을 지운다)
//==============================================================================
/**
 * @param { object } data - 씬 문서.
 * @param { Array<string | number | object> } path - 경로.
 * @param { any } value - 값.
 * @returns { object } 고친 문서.
 */
export function writeValue(data, path, value) {
	if (path.length === 0) {
		return value;
	}
	const container = data !== undefined && data !== null ? data : (typeof path[0] === "number" ? [] : {});
	const key = readKey(container, path[0]);
	if (key === -1) {
		return data;
	}
	if (System.Array.isArray(container) && key >= container.length) {
		// 아직 적지 않은 번호면 그 앞까지 빈 것으로 채운다. (지형 파일에만 있는 레이어)
		return value === undefined ? data : [...container, ...System.Array.from({ length: key - container.length }, () => ({})), path.length === 1 ? value : writeValue({}, path.slice(1), value)];
	}
	const nextValue = path.length === 1 ? value : writeValue(container[key], path.slice(1), value);
	if (nextValue === container[key]) {
		return container;
	}
	if (System.Array.isArray(container)) {
		return nextValue === undefined ? container.filter((item, index) => index !== key) : container.map((item, index) => index === key ? nextValue : item);
	}
	const isPruned = nextValue !== undefined && PRUNED_GROUP_SET.has(key) && System.Object.keys(nextValue).length === 0;
	if (nextValue === undefined || isPruned) {
		const { [key]: removed, ...rest } = container;
		return rest;
	}
	return { ...container, [key]: nextValue };
}

//==============================================================================
// 두 객체의 다른 칸. (Scene3D 의 고치는 함수가 받는 꼴, 없어진 칸은 null)
//==============================================================================
/**
 * @param { object | undefined } from - 앞의 값.
 * @param { object } to - 뒤의 값.
 * @returns { object | null } 다른 칸만. (같으면 null)
 */
export function readDifference(from, to) {
	if (from === to) {
		return null;
	}
	const base = from !== undefined && from !== null ? from : {};
	const difference = {};
	let isDifferent = false;
	for (const name of System.Object.keys(base)) {
		if (to[name] === undefined && base[name] !== undefined) {
			difference[name] = null;
			isDifferent = true;
		}
	}
	for (const name of System.Object.keys(to)) {
		if (to[name] === base[name] || isSameSceneValue(to[name], base[name])) {
			continue;
		}
		const isGroup = isRecord(to[name]) && isRecord(base[name]);
		difference[name] = isGroup ? readDifference(base[name], to[name]) : to[name];
		isDifferent = true;
	}
	return isDifferent ? difference : null;
}

function isRecord(value) {
	return typeof value === "object" && value !== null && !System.Array.isArray(value);
}

//==============================================================================
// 겹치지 않는 이름 짓기. ("wall" 이 있으면 "wall 2", 찾은 번호를 기억해 수천 개를 지어도 느려지지 않는다)
//==============================================================================
export class NameMaker {
	/** @private @type { Set<string> } */ #usedNameSet;
	/** @private @type { Map<string, number> } */ #nextNumberTable;

	/**
	 * @param { Array<object> } list - 이미 쓰는 것들. (name 이 든 목록)
	 */
	constructor(list) {
		this.#usedNameSet = new System.Set((list !== undefined ? list : []).map((item) => item.name));
		this.#nextNumberTable = new System.Map();
	}

	/**
	 * @param { string } name - 바라는 이름.
	 * @returns { string } 겹치지 않는 이름. (다음부터는 쓴 이름으로 친다)
	 */
	make(name) {
		if (!this.#usedNameSet.has(name)) {
			this.#usedNameSet.add(name);
			return name;
		}
		const match = /^(.*?) (\d+)$/.exec(name);
		const baseName = match !== null ? match[1] : name;
		let number = this.#nextNumberTable.has(baseName) ? this.#nextNumberTable.get(baseName) : 2;
		while (this.#usedNameSet.has(`${baseName} ${number}`)) {
			number += 1;
		}
		this.#nextNumberTable.set(baseName, number + 1);
		const madeName = `${baseName} ${number}`;
		this.#usedNameSet.add(madeName);
		return madeName;
	}
}

//==============================================================================
// 물체의 자리, 돌림, 크기. (적지 않은 칸은 처음 값)
//==============================================================================
export function readTransform(object) {
	return {
		position: object.position !== undefined ? object.position : [...ZERO_VECTOR],
		rotation: object.rotation !== undefined ? object.rotation : [...IDENTITY_QUATERNION],
		scale: object.scale !== undefined ? object.scale : [...ONE_VECTOR],
	};
}

//==============================================================================
// 물체에 자리, 돌림, 크기 쓰기. (준 것만, 자릿수를 다듬고 처음 값이면 칸을 지운다, 지형은 옮기기만 하므로 자리만)
//==============================================================================
export function writeTransform(object, transform) {
	let nextObject = object;
	const write = (name, value, defaultValue, digitCount) => {
		if (value === undefined) {
			return;
		}
		const rounded = roundVector(value, digitCount);
		const isDefault = rounded.every((item, index) => item === defaultValue[index]) && object[name] === undefined;
		if (!isDefault && !isSameSceneValue(nextObject[name], rounded)) {
			nextObject = { ...nextObject, [name]: rounded };
		}
	};
	write("position", transform.position, ZERO_VECTOR, POSITION_DIGIT_COUNT);
	if (isGroundObject(object)) {
		return nextObject;
	}
	write("rotation", transform.rotation !== undefined ? normalizeQuaternion(transform.rotation) : undefined, IDENTITY_QUATERNION, ROTATION_DIGIT_COUNT);
	write("scale", transform.scale, ONE_VECTOR, POSITION_DIGIT_COUNT);
	return nextObject;
}

//==============================================================================
// 이름으로 물체를 바꾸기. (바꿀 것의 표, 나머지는 그대로)
//==============================================================================
/**
 * @param { object } data - 씬 문서.
 * @param { Map<string, object> } objectTable - 이름 → 새 물체.
 * @returns { object } 고친 문서.
 */
export function replaceObjects(data, objectTable) {
	if (objectTable.size === 0) {
		return data;
	}
	return { ...data, objects: data.objects.map((object) => objectTable.has(object.name) ? objectTable.get(object.name) : object) };
}

//==============================================================================
// 옮기기만 하는 물체인지. (지형과 뿌리기는 돌리거나 키우지 않는다)
//==============================================================================
export function isGroundObject(object) {
	return object.terrain !== undefined || object.foliage !== undefined;
}

//==============================================================================
// 저의 모양이 있는 물체인지. (아니면 빈 물체다)
//==============================================================================
export function isShapedObject(object) {
	return object.mesh !== undefined || object.model !== undefined || object.prefab !== undefined || isGroundObject(object);
}

//==============================================================================
// 묶거나 자리만 나타내는 물체인지. (모양도 빛도 없다)
//==============================================================================
export function isEmptyObject(object) {
	return !isShapedObject(object) && object.light === undefined;
}

//==============================================================================
// 뿌리기 종류의 단계들을 바꾼 물체. (뿌리기가 아니거나 바뀐 것이 없으면 그대로)
//==============================================================================
/**
 * @param { object } object - 물체.
 * @param { Function } convert - (단계) => 단계. (그대로면 같은 객체)
 * @returns { object } 물체.
 */
export function mapFoliageLevels(object, convert) {
	if (!isRecord(object.foliage)) {
		return object;
	}
	let isChanged = false;
	const types = readFoliageTypes(object.foliage).map((type) => {
		const levels = readFoliageLevels(type);
		const nextLevels = levels.map(convert);
		if (nextLevels.every((level, index) => level === levels[index])) {
			return type;
		}
		isChanged = true;
		return { ...type, levels: nextLevels };
	});
	return isChanged ? { ...object, foliage: { ...object.foliage, types: types } } : object;
}

//==============================================================================
// 목록 읽기. (없으면 빈 배열)
//==============================================================================
export function readList(data, name) {
	return System.Array.isArray(data[name]) ? data[name] : [];
}

//==============================================================================
// 씬이 읽는 파일의 경로들. (모델, 프리팹, 지형, 뿌리기, 텍스처, 환경 그림, 색 표, 구운 것, 프리팹 안의 것은 readWholeFileTable)
//==============================================================================
/**
 * @param { object } data - 씬 문서.
 * @returns { Map<string, string> } 경로 → 갈래. ("model", "prefab", "terrain", "foliage", "texture", "environment", "data", "navigation")
 */
export function readFileTable(data) {
	const fileTable = new System.Map();
	const add = (path, kind) => {
		if (typeof path === "string" && path !== "") {
			fileTable.set(joinScenePath("", path), kind);
		}
	};
	for (const name of ["model", "prefab"]) {
		new System.Set(readList(data, "objects").map((object) => object[name])).forEach((path) => add(path, name));
	}
	for (const object of readList(data, "objects")) {
		if (isRecord(object.terrain)) {
			add(object.terrain.file, "terrain");
			readTerrainLayers(object.terrain).forEach((layer) => TERRAIN_LAYER_TEXTURE_NAME_LIST.forEach((name) => add(layer[name], "texture")));
		}
		if (isRecord(object.foliage)) {
			add(object.foliage.file, "foliage");
			readFoliageTypes(object.foliage).flatMap(readFoliageLevels).forEach((level) => add(level.model, "model"));
		}
	}
	const usedMaterialSet = new System.Set(readList(data, "objects").flatMap(readObjectMaterialNames));
	for (const material of readList(data, "materials")) {
		if (usedMaterialSet.has(material.name)) {
			for (const name of readTextureNameList(material)) {
				add(readTexturePath(material[name]), "texture");
			}
		}
	}
	const environment = data.environment !== undefined && data.environment !== null ? data.environment : {};
	add(environment.file, "environment");
	(System.Array.isArray(environment.faceFiles) ? environment.faceFiles : []).forEach((path) => add(path, "environment"));
	add(readValue(data, ["toon", "rampTexture", "file"]), "texture");
	add(readValue(data, ["postProcess", "colorLookup", "file"]), "data");
	add(data.lightmap, "data");
	add(data.lightProbes, "data");
	add(readValue(data, ["navigation", "file"]), "navigation");
	for (const probe of readList(data, "reflectionProbes")) {
		(System.Array.isArray(probe.faceFiles) ? probe.faceFiles : []).forEach((path) => add(path, "environment"));
	}
	return fileTable;
}

//==============================================================================
// 프리팹 안의 것까지 씬이 읽는 파일의 경로들.
//==============================================================================
/**
 * @param { object } data - 씬 문서.
 * @param { Function } readPrefab - (경로) => 읽은 프리팹 | null.
 * @returns { Map<string, string> } 경로 → 갈래.
 */
export function readWholeFileTable(data, readPrefab) {
	const fileTable = readFileTable(data);
	for (const [path, kind] of fileTable) { // 도는 동안 넣은 것도 이어서 돈다.
		const prefab = kind === "prefab" ? readPrefab(path) : null;
		for (const [innerPath, innerKind] of prefab !== null ? readFileTable(prefab) : []) {
			if (!fileTable.has(innerPath)) {
				fileTable.set(innerPath, innerKind);
			}
		}
	}
	return fileTable;
}

//==============================================================================
// 구운 라이트맵의 자료(lightmap.json)가 곁에 두고 부르는 그림과 모형과 프로브의 이름.
//==============================================================================
/**
 * @param { Uint8Array } bytes - lightmap.json 의 바이트.
 * @returns { Array<string> } 같은 폴더의 파일 이름들. (읽지 못하는 자료면 빈 것)
 */
export function readLightmapFileNames(bytes) {
	let bake = null;
	try {
		bake = System.JSON.parse(new System.TextDecoder().decode(bytes));
	}
	catch (error) {
		return []; // 엔진이 씬을 읽을 때 알린다.
	}
	if (!isRecord(bake)) {
		return [];
	}
	return [...readList(bake, "lightmaps").filter(isRecord).flatMap((entry) => [entry.color, entry.colorRgbm, entry.direction]), ...readList(bake, "meshes").filter(isRecord).map((entry) => entry.file), readValue(bake, ["lightProbes"])].filter((name) => typeof name === "string");
}

//==============================================================================
// 씬 파일의 글 읽기. (null 을 적은 칸은 적지 않은 것과 같아 뺀다, 게임의 자료인 userData 의 속은 그대로 둔다)
//==============================================================================
/**
 * @param { string } jsonText - 씬 파일의 글.
 * @returns { object } 문서. (씬 파일이 아니면 던진다)
 */
export function readSceneText(jsonText) {
	return dropNullValues(parseSceneText(jsonText));
}

function dropNullValues(value) {
	if (System.Array.isArray(value)) {
		return value.map(dropNullValues);
	}
	if (!isRecord(value)) {
		return value;
	}
	return System.Object.fromEntries(System.Object.entries(value).filter(([, entry]) => entry !== null).map(([name, entry]) => [name, name === "userData" ? entry : dropNullValues(entry)]));
}

//==============================================================================
// 프리팹 파일 읽기. (엔진이 펼치는 꼴로, 재질은 "파일#이름", 경로는 씬에서 본 것)
//==============================================================================
/**
 * @param { Uint8Array } bytes - 파일의 바이트.
 * @param { string } path - 씬에서 본 그 파일의 경로.
 * @returns { object | null } { file, materials, objects }. (씬 파일이 아니면 null)
 */
export function readPrefabBytes(bytes, path) {
	try {
		return readScenePrefab(readSceneText(new System.TextDecoder().decode(bytes)), path);
	}
	catch {
		return null;
	}
}

//==============================================================================
// 재질의 텍스처 칸 이름들과 그 경로.
//==============================================================================
export function readTextureNameList(material) {
	return System.Object.keys(material).filter((name) => name.endsWith("Texture") && readTexturePath(material[name]) !== null);
}

export function readTexturePath(value) {
	if (typeof value === "string") {
		return value;
	}
	return isRecord(value) && typeof value.file === "string" ? value.file : null;
}

//==============================================================================
// 없는 파일을 가리키는 칸을 뺀 문서. (엔진은 파일이 하나라도 없으면 씬을 열지 않는다, 도구의 문서에는 그대로 남아 저장된다)
//==============================================================================
/**
 * @param { object } object - 물체.
 * @param { Set<string> } missingFileSet - 없는 파일의 경로. (안의 파일이 없는 프리팹까지)
 * @returns { object } 모델과 프리팹과 지형과 뿌리기를 뺀 물체. (그 모양에서 정하던 충돌도 뺀다, 지형의 레이어 그림은 그 칸만 뺀다, 뿌리기의 단계는 같은 종류의 다른 단계로 채운다, 없는 파일이 아니면 그대로)
 */
export function stripMissingModel(object, missingFileSet) {
	const isMissing = (path) => typeof path === "string" && missingFileSet.has(joinScenePath("", path));
	const result = ["model", "prefab"].reduce((stripped, name) => isMissing(object[name]) ? [name, "collider", "streaming"].reduce((next, strippedName) => writeValue(next, [strippedName], undefined), stripped) : stripped, object);
	if (isRecord(object.foliage)) {
		if (isMissing(object.foliage.file)) {
			return writeValue(result, ["foliage"], undefined);
		}
		if (!readFoliageTypes(object.foliage).flatMap(readFoliageLevels).some((level) => isMissing(level.model))) {
			return result;
		}
		const types = readFoliageTypes(object.foliage).map((type) => {
			const keptLevel = readFoliageLevels(type).find((level) => !isMissing(level.model));
			return { ...type, levels: keptLevel !== undefined ? readFoliageLevels(type).map((level) => isMissing(level.model) ? keptLevel : level) : [] };
		});
		return { ...result, foliage: { ...object.foliage, types: types } };
	}
	if (!isRecord(object.terrain)) {
		return result;
	}
	if (isMissing(object.terrain.file)) {
		return writeValue(writeValue(result, ["terrain"], undefined), ["collider"], undefined);
	}
	return readTerrainLayers(object.terrain).reduce((stripped, layer, index) => {
		return TERRAIN_LAYER_TEXTURE_NAME_LIST.filter((name) => isMissing(layer[name])).reduce((layerStripped, name) => writeValue(layerStripped, ["terrain", "layers", index, name], undefined), stripped);
	}, result);
}

export function stripMissingTextures(material, missingFileSet) {
	const missingNameList = readTextureNameList(material).filter((name) => missingFileSet.has(joinScenePath("", readTexturePath(material[name]))));
	return missingNameList.reduce((result, name) => writeValue(result, [name], undefined), material);
}

export function stripMissingSections(data, missingFileSet) {
	const isMissing = (path) => typeof path === "string" && missingFileSet.has(joinScenePath("", path));
	let result = data;
	for (const path of [[SceneSection3D.environment, "file"], [SceneSection3D.lightmap], [SceneSection3D.lightProbes]]) {
		if (isMissing(readValue(result, path))) {
			result = writeValue(result, path, undefined);
		}
	}
	if (isMissing(readValue(result, ["toon", "rampTexture", "file"]))) {
		result = writeValue(result, ["toon", "rampTexture"], undefined);
	}
	if (isMissing(readValue(result, ["postProcess", "colorLookup", "file"]))) {
		result = writeValue(result, ["postProcess", "colorLookup"], undefined);
	}
	const faceFiles = readValue(result, ["environment", "faceFiles"]);
	if (System.Array.isArray(faceFiles) && faceFiles.some(isMissing)) {
		result = writeValue(result, ["environment", "faceFiles"], undefined);
	}
	readList(result, "reflectionProbes").forEach((probe, index) => {
		if (System.Array.isArray(probe.faceFiles) && probe.faceFiles.some(isMissing)) {
			result = writeValue(result, ["reflectionProbes", index, "faceFiles"], undefined);
		}
	});
	return result;
}


//==============================================================================
// 물체들의 짜임. (이름표, 부모와 자식, 월드 행렬, 문서의 objects 하나마다 한 번 짓는다)
// - 월드 행렬은 물체의 객체로 기억한다. 하나를 옮기면 그것과 자식만 다시 셈한다.
//==============================================================================
export class SceneLayout {
	/** @private @type { Array<object> } */ #objects;
	/** @private @type { Map<string, object> } */ #objectTable;
	/** @private @type { Map<string, Array<string>> } */ #childTable; // 부모의 이름 → 자식들. (맨 위는 빈 글)
	/** @private @type { WeakMap<object, object> } */ #matrixCache; // 물체 → { parentMatrix, matrix }.

	constructor() {
		this.#objects = [];
		this.#objectTable = new System.Map();
		this.#childTable = new System.Map();
		this.#matrixCache = new System.WeakMap();
	}

	/**
	 * @param { object } data - 씬 문서.
	 */
	setData(data) {
		const objects = readList(data, "objects");
		if (objects === this.#objects) {
			return;
		}
		this.#objects = objects;
		this.#objectTable = new System.Map(objects.map((object) => [object.name, object]));
		this.#childTable = new System.Map();
		for (const object of objects) {
			const parentName = this.#objectTable.has(object.parent) ? object.parent : "";
			const childList = this.#childTable.get(parentName);
			if (childList !== undefined) {
				childList.push(object.name);
			}
			else {
				this.#childTable.set(parentName, [object.name]);
			}
		}
	}

	getObjects() {
		return this.#objects;
	}

	/**
	 * @param { string } name - 이름.
	 * @returns { object | null } 물체.
	 */
	findObject(name) {
		const object = this.#objectTable.get(name);
		return object !== undefined ? object : null;
	}

	/**
	 * @param { string } name - 부모의 이름. (맨 위는 빈 글)
	 * @returns { Array<string> } 자식의 이름.
	 */
	getChildNameList(name) {
		const childList = this.#childTable.get(name);
		return childList !== undefined ? childList : [];
	}

	//==============================================================================
	// 딸린 것까지의 이름. (자신이 맨 앞)
	//==============================================================================
	readBranchNameList(name) {
		const nameList = [name];
		for (let index = 0; index < nameList.length; ++index) {
			nameList.push(...this.getChildNameList(nameList[index]));
		}
		return nameList;
	}

	//==============================================================================
	// 고른 것 가운데 부모가 함께 골라진 것을 뺀 것. (두 번 옮기지 않게)
	//==============================================================================
	readRootNameList(nameList) {
		const nameSet = new System.Set(nameList);
		return nameList.filter((name) => {
			for (let object = this.findObject(name); object !== null && object.parent !== undefined; object = this.findObject(object.parent)) {
				if (nameSet.has(object.parent)) {
					return false;
				}
			}
			return this.findObject(name) !== null;
		});
	}

	//==============================================================================
	// 보이는지. (부모가 숨으면 같이 숨는다)
	//==============================================================================
	isShown(name) {
		for (let object = this.findObject(name); object !== null; object = object.parent !== undefined ? this.findObject(object.parent) : null) {
			if (object.isVisible === false) {
				return false;
			}
		}
		return true;
	}

	//==============================================================================
	// 월드 행렬.
	//==============================================================================
	getWorldMatrix(name) {
		const object = this.findObject(name);
		if (object === null) {
			return IDENTITY_MATRIX;
		}
		const parentMatrix = this.getParentMatrix(name);
		const cached = this.#matrixCache.get(object);
		if (cached !== undefined && cached.parentMatrix === parentMatrix) {
			return cached.matrix;
		}
		const transform = readTransform(object);
		const localMatrix = composeMatrix(transform.position, normalizeQuaternion(transform.rotation), transform.scale);
		const matrix = parentMatrix === IDENTITY_MATRIX ? localMatrix : multiplyMatrix(parentMatrix, localMatrix);
		this.#matrixCache.set(object, { parentMatrix: parentMatrix, matrix: matrix });
		return matrix;
	}

	getParentMatrix(name) {
		const object = this.findObject(name);
		return object !== null && object.parent !== undefined && this.findObject(object.parent) !== null ? this.getWorldMatrix(object.parent) : IDENTITY_MATRIX;
	}

	getWorldRotation(name) {
		return decomposeMatrix(this.getWorldMatrix(name)).rotation;
	}

	//==============================================================================
	// 월드의 자리 그대로 다른 부모 아래로 옮길 때의 자리, 돌림, 크기.
	//==============================================================================
	readTransformUnder(name, parentName) {
		const parentMatrix = parentName !== null ? this.getWorldMatrix(parentName) : IDENTITY_MATRIX;
		const inverseMatrix = invertMatrix(parentMatrix);
		return decomposeMatrix(inverseMatrix !== null ? multiplyMatrix(inverseMatrix, this.getWorldMatrix(name)) : this.getWorldMatrix(name));
	}
}
