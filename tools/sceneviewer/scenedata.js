//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { isSameSceneValue, joinScenePath, SceneSection3D } from "../../src/graphics3d/scene3ddocument.js";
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
const PRUNED_GROUP_SET = new System.Set(["drawOptions"]); // 비면 칸째 지우는 묶음. (빈 객체와 없는 것이 같은 뜻인 것만)


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 경로 한 마디가 가리키는 열쇠.
//==============================================================================
function readKey(container, part) {
	return typeof part === "object" ? container.findIndex((item) => item.name === part.name) : part;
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
	const container = data !== undefined && data !== null ? data : {};
	const key = readKey(container, path[0]);
	if (key === -1) {
		return data;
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
// 물체에 자리, 돌림, 크기 쓰기. (준 것만, 자릿수를 다듬고 처음 값이면 칸을 지운다)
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
// 목록 읽기. (없으면 빈 배열)
//==============================================================================
export function readList(data, name) {
	return System.Array.isArray(data[name]) ? data[name] : [];
}

//==============================================================================
// 씬이 읽는 파일의 경로들. (모델, 텍스처, 환경 그림, 색 표, 구운 것)
//==============================================================================
/**
 * @param { object } data - 씬 문서.
 * @returns { Map<string, string> } 경로 → 갈래. ("model", "texture", "environment", "data")
 */
export function readFileTable(data) {
	const fileTable = new System.Map();
	const add = (path, kind) => {
		if (typeof path === "string" && path !== "") {
			fileTable.set(joinScenePath("", path), kind);
		}
	};
	for (const object of readList(data, "objects")) {
		add(object.model, "model");
	}
	const usedMaterialSet = new System.Set(readList(data, "objects").flatMap((object) => [object.material, ...(System.Array.isArray(object.drawableMaterials) ? object.drawableMaterials.map((entry) => entry.material) : [])]));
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
	for (const probe of readList(data, "reflectionProbes")) {
		(System.Array.isArray(probe.faceFiles) ? probe.faceFiles : []).forEach((path) => add(path, "environment"));
	}
	return fileTable;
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
 * @param { Set<string> } missingFileSet - 없는 파일의 경로.
 * @returns { object } 모델을 뺀 물체. (없는 파일이 아니면 그대로)
 */
export function stripMissingModel(object, missingFileSet) {
	if (typeof object.model !== "string" || !missingFileSet.has(joinScenePath("", object.model))) {
		return object;
	}
	const { model, ...rest } = object;
	return rest;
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
