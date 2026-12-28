//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { readObjectMaterialNames } from "../../src/graphics3d/scene3ddocument.js";
import { isShapedObject, mapFoliageLevels, NameMaker, readList, readValue, writeTransform, writeValue } from "./scenedata.js";
import { parseId, readPlacement, writePlacements } from "./placement.js";
import { addVector, roundVector, subtractVector } from "./scenemath.js";


//==============================================================================
// 씬을 고치는 일. (문서를 받아 고친 문서와 새로 고를 것을 돌려준다, 엔진과 화면은 모른다)
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const DEFAULT_MATERIAL_NAME = "default";
export const POINT_LIGHT_LIMIT = 8; // 엔진의 셰이더가 받는 수.


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 물체 더하기. (겹치는 이름에는 번호를 붙인다)
//==============================================================================
/**
 * @param { object } data - 씬 문서.
 * @param { Array<object> } objectList - 더할 물체. (name 은 바라는 이름, parent 는 이 목록 안의 이름이거나 문서에 있는 이름)
 * @returns { { data: object, selection: Array<string> } } 고친 문서와 고를 것.
 */
export function addObjects(data, objectList) {
	const objects = readList(data, "objects");
	const nameMaker = new NameMaker(objects);
	const renamedTable = new System.Map();
	const addedList = objectList.map((object) => {
		const name = nameMaker.make(object.name);
		renamedTable.set(object.name, name);
		return { ...object, name: name };
	}).map((object) => {
		const nextObject = object.parent !== undefined && renamedTable.has(object.parent) ? { ...object, parent: renamedTable.get(object.parent) } : object;
		return object.foliage !== undefined && renamedTable.has(object.foliage.surface) ? writeValue(nextObject, ["foliage", "surface"], renamedTable.get(object.foliage.surface)) : nextObject;
	});
	const addedNameSet = new System.Set(addedList.map((object) => object.name));
	return { data: { ...data, objects: [...objects, ...addedList] }, selection: addedList.filter((object) => !addedNameSet.has(object.parent)).map((object) => "object:" + object.name) };
}

//==============================================================================
// 기본 도형 더하기. (재질을 고르지 않았으면 기본 재질을 짓는다)
//==============================================================================
export function addMesh(data, type, name, position, materialName = null) {
	let result = data;
	let usedMaterialName = materialName;
	if (usedMaterialName === null) {
		const materials = readList(data, "materials");
		const defaultMaterial = materials.find((material) => material.name === DEFAULT_MATERIAL_NAME);
		usedMaterialName = DEFAULT_MATERIAL_NAME;
		if (defaultMaterial === undefined) {
			result = { ...result, materials: [...materials, createMaterial(DEFAULT_MATERIAL_NAME, readDefaultMaterialType(data))] };
		}
	}
	return addObjects(result, [writeTransform({ name: name, mesh: { type: type }, material: usedMaterialName, collider: {} }, { position: position })]);
}

//==============================================================================
// 새 재질의 갈래. (툰으로 꾸민 씬이면 툰)
//==============================================================================
export function readDefaultMaterialType(data) {
	const materials = readList(data, "materials").filter((material) => material.type !== "unlit");
	return materials.length > 0 && materials.every((material) => material.type === "toon") ? "toon" : "lit";
}

export function createMaterial(name, type) {
	return type === "toon" ? { name: name, type: "toon", tintColor: [0.72, 0.72, 0.74, 1] } : (type === "unlit" ? { name: name, type: "unlit", baseColorFactor: [0.72, 0.72, 0.74] } : { name: name, type: type, baseColorFactor: [0.55, 0.55, 0.56], roughnessFactor: 0.7 });
}

export function addMaterial(data, material) {
	const materials = readList(data, "materials");
	const name = new NameMaker(materials).make(material.name);
	return { data: { ...data, materials: [...materials, { ...material, name: name }] }, name: name };
}

//==============================================================================
// 점광과 스포트라이트. (씬 파일의 light.pointLights)
//==============================================================================
export function addPointLight(data, isSpot, position) {
	const light = { position: roundVector(position, 4), color: [1, 0.86, 0.66], intensity: isSpot ? 6 : 3, range: isSpot ? 8 : 6 };
	if (isSpot) {
		System.Object.assign(light, { direction: [0, -1, 0], innerConeAngle: 0.35, outerConeAngle: 0.6 });
	}
	const pointLights = readPointLights(data);
	return { data: writeValue(data, ["light", "pointLights"], [...pointLights, light]), selection: ["light:" + pointLights.length] };
}

export function readPointLights(data) {
	const pointLights = readValue(data, ["light", "pointLights"]);
	return pointLights !== undefined ? pointLights : [];
}

export function addProbe(data, name, position) {
	const probes = readList(data, "reflectionProbes");
	const probe = {
		name: new NameMaker(probes).make(name), position: roundVector(position, 4), minimum: roundVector(subtractVector(position, [3, 1.5, 3]), 4), maximum: roundVector(addVector(position, [3, 2.5, 3]), 4), blendDistance: 0.5,
	};
	return { data: { ...data, reflectionProbes: [...probes, probe] }, selection: ["probe:" + probes.length] };
}

export function addCamera(data, camera) {
	const cameras = readList(data, "cameras");
	const name = new NameMaker(cameras).make(camera.name);
	const result = { ...data, cameras: [...cameras, { ...camera, name: name }] };
	if (cameras.length === 0) {
		result.activeCamera = name;
	}
	return { data: result, selection: ["camera:" + name] };
}

//==============================================================================
// 고른 것 복제. (딸린 물체까지, 부모는 그대로, 재질은 나눠 쓴다)
//==============================================================================
/**
 * @param { object } data - 씬 문서.
 * @param { SceneLayout } layout - 그 짜임.
 * @param { Array<string> } selection - 고른 것.
 * @returns { { data: object, selection: Array<string> } } 고친 문서와 복제한 것.
 */
export function duplicate(data, layout, selection) {
	let result = data;
	const nextSelection = [];
	const rootNameList = layout.readRootNameList(selection.filter((id) => id.startsWith("object:")).map((id) => id.slice(7)));
	if (rootNameList.length > 0) {
		const objectList = rootNameList.flatMap((name) => layout.readBranchNameList(name)).map((name) => layout.findObject(name));
		const added = addObjects(result, objectList);
		result = added.data;
		nextSelection.push(...added.selection);
	}
	for (const id of selection) {
		const { kind, key } = parseId(id);
		if (kind === "light") {
			const pointLights = readPointLights(result);
			result = writeValue(result, ["light", "pointLights"], [...pointLights, pointLights[System.Number(key)]]);
			nextSelection.push("light:" + pointLights.length);
		}
		else if (kind === "probe") {
			const probes = readList(result, "reflectionProbes");
			const probe = probes[System.Number(key)];
			result = { ...result, reflectionProbes: [...probes, { ...probe, ...(probe.name !== undefined ? { name: new NameMaker(probes).make(probe.name) } : {}) }] };
			nextSelection.push("probe:" + probes.length);
		}
		else if (kind === "camera") {
			const added = addCamera(result, readList(result, "cameras").find((camera) => camera.name === key));
			result = added.data;
			nextSelection.push(...added.selection);
		}
	}
	return { data: result, selection: nextSelection.length > 0 ? nextSelection : selection };
}

//==============================================================================
// 고른 것 지우기. (딸린 물체까지, 지운 물체에 맞추던 카메라는 장면 전체에 맞춘다)
//==============================================================================
export function remove(data, layout, selection) {
	const nameSet = new System.Set(selection.filter((id) => id.startsWith("object:")).flatMap((id) => layout.readBranchNameList(id.slice(7))));
	let result = data;
	if (nameSet.size > 0) {
		result = { ...result, objects: readList(result, "objects").filter((object) => !nameSet.has(object.name)) };
		result = mapCameras(result, (camera) => camera.fit !== undefined && nameSet.has(camera.fit.object) ? writeValue(camera, ["fit", "object"], undefined) : camera);
	}
	const readKeySet = (kind) => new System.Set(selection.map(parseId).filter((entry) => entry.kind === kind).map((entry) => entry.key));
	const lightKeySet = readKeySet("light");
	if (lightKeySet.size > 0) {
		const pointLights = readPointLights(result).filter((light, index) => !lightKeySet.has(String(index)));
		result = writeValue(result, ["light", "pointLights"], pointLights.length > 0 ? pointLights : undefined);
	}
	const probeKeySet = readKeySet("probe");
	if (probeKeySet.size > 0) {
		const probes = readList(result, "reflectionProbes").filter((probe, index) => !probeKeySet.has(String(index)));
		result = writeValue(result, ["reflectionProbes"], probes.length > 0 ? probes : undefined);
	}
	const cameraKeySet = readKeySet("camera");
	if (cameraKeySet.size > 0) {
		const cameras = readList(result, "cameras").filter((camera) => !cameraKeySet.has(camera.name));
		result = { ...result, cameras: cameras };
		if (cameraKeySet.has(result.activeCamera)) {
			result = writeValue(result, ["activeCamera"], cameras.length > 0 ? cameras[0].name : undefined);
		}
	}
	return { data: result, selection: [] };
}

export function mapCameras(data, convert) {
	const cameras = readList(data, "cameras");
	const nextCameras = cameras.map(convert);
	return nextCameras.every((camera, index) => camera === cameras[index]) ? data : { ...data, cameras: nextCameras };
}

//==============================================================================
// 이름 바꾸기. (그 이름을 가리키던 칸까지, 겹치면 번호를 붙인다)
// - 구운 라이트맵은 구울 때의 이름으로 찾으므로, 라이트맵이 걸린 씬이면 앞의 이름을 lightmapName 에 적어 둔다. (Scene3D.renameObject 와 같다)
//==============================================================================
/**
 * @param { object } data - 씬 문서.
 * @param { string } id - 번호표. (object, camera, material, probe)
 * @param { string } wantedName - 바라는 이름.
 * @returns { { data: object, id: string } } 고친 문서와 새 번호표.
 */
export function rename(data, id, wantedName) {
	const { kind, key } = parseId(id);
	const cleanName = wantedName.trim();
	if (cleanName === "" || cleanName === key) {
		return { data: data, id: id };
	}
	const listName = { object: "objects", camera: "cameras", material: "materials", probe: "reflectionProbes" }[kind];
	const list = readList(data, listName);
	if (kind === "probe") {
		const index = System.Number(key);
		const name = new NameMaker(list.filter((probe, probeIndex) => probeIndex !== index && probe.name !== undefined)).make(cleanName);
		return { data: writeValue(data, ["reflectionProbes", index, "name"], name), id: id };
	}
	const name = new NameMaker(list.filter((item) => item.name !== key)).make(cleanName);
	let result = { ...data, [listName]: list.map((item) => item.name === key ? { ...item, name: name } : item) };
	if (kind === "object") {
		result.objects = result.objects.map((object) => {
			if (object.name === name && typeof data.lightmap === "string" && object.lightmapName === undefined && (object.mesh !== undefined || object.model !== undefined || object.prefab !== undefined)) {
				return { ...object, lightmapName: key };
			}
			const nextObject = object.parent === key ? { ...object, parent: name } : object;
			return object.foliage !== undefined && object.foliage.surface === key ? writeValue(nextObject, ["foliage", "surface"], name) : nextObject;
		});
		result = mapCameras(result, (camera) => camera.fit !== undefined && camera.fit.object === key ? writeValue(camera, ["fit", "object"], name) : camera);
	}
	else if (kind === "camera" && data.activeCamera === key) {
		result.activeCamera = name;
	}
	else if (kind === "material") {
		result.objects = readList(result, "objects").map((object) => {
			const isUsedInParts = System.Array.isArray(object.drawableMaterials) && object.drawableMaterials.some((entry) => entry.material === key);
			if (object.material !== key && !isUsedInParts) {
				return mapFoliageLevels(object, (level) => level.material === key ? { ...level, material: name } : level);
			}
			const nextObject = object.material === key ? { ...object, material: name } : { ...object };
			if (isUsedInParts) {
				nextObject.drawableMaterials = object.drawableMaterials.map((entry) => entry.material === key ? { ...entry, material: name } : entry);
			}
			return nextObject;
		});
	}
	return { data: result, id: `${kind}:${name}` };
}

//==============================================================================
// 부모와 차례 바꾸기. (월드의 자리는 그대로)
//==============================================================================
/**
 * @param { object } data - 씬 문서.
 * @param { SceneLayout } layout - 그 짜임.
 * @param { Array<string> } nameList - 옮길 물체.
 * @param { string | null } parentName - 새 부모. (맨 위는 null)
 * @param { string | null } beforeName - 이 물체 앞에 둔다. (null 은 맨 뒤)
 * @returns { object } 고친 문서. (자기 안으로 넣으려 하면 그대로)
 */
export function reparent(data, layout, nameList, parentName, beforeName) {
	const rootNameList = layout.readRootNameList(nameList);
	if (rootNameList.length === 0 || (parentName !== null && rootNameList.some((name) => layout.readBranchNameList(name).includes(parentName)))) {
		return data;
	}
	const movedNameSet = new System.Set(rootNameList);
	const movedList = rootNameList.map((name) => {
		const object = layout.findObject(name);
		const currentParentName = object.parent !== undefined ? object.parent : null;
		if (currentParentName === parentName) {
			return object;
		}
		const { parent, ...rest } = writeTransform(object, layout.readTransformUnder(name, parentName));
		return parentName !== null ? insertParent(rest, parentName) : rest;
	});
	const restList = readList(data, "objects").filter((object) => !movedNameSet.has(object.name));
	const beforeIndex = beforeName !== null ? restList.findIndex((object) => object.name === beforeName) : -1;
	const index = beforeIndex >= 0 ? beforeIndex : restList.length;
	const nextObjects = [...restList.slice(0, index), ...movedList, ...restList.slice(index)];
	const isSame = nextObjects.every((object, objectIndex) => object === data.objects[objectIndex]);
	return isSame ? data : { ...data, objects: nextObjects };
}

function insertParent(object, parentName) {
	const { name, ...rest } = object;
	return { name: name, parent: parentName, ...rest };
}

//==============================================================================
// 빈 물체로 묶기. (묶음의 자리는 고른 것들의 바닥 가운데)
//==============================================================================
export function group(data, layout, nameList, groupName, position) {
	const rootNameList = layout.readRootNameList(nameList);
	const parentNameSet = new System.Set(rootNameList.map((name) => layout.findObject(name).parent));
	const commonParentName = parentNameSet.size === 1 ? System.Array.from(parentNameSet)[0] : undefined;
	const groupObject = { name: new NameMaker(readList(data, "objects")).make(groupName) };
	if (commonParentName !== undefined) {
		groupObject.parent = commonParentName;
	}
	const grouped = { ...data, objects: [...readList(data, "objects"), groupObject] };
	const groupedLayout = new layout.constructor();
	groupedLayout.setData(grouped);
	const placed = writePlacements(grouped, groupedLayout, new System.Map([["object:" + groupObject.name, { position: position }]]), () => null);
	groupedLayout.setData(placed);
	return { data: reparent(placed, groupedLayout, rootNameList, groupObject.name, null), selection: ["object:" + groupObject.name] };
}

//==============================================================================
// 묶음 풀기. (딸린 것을 한 층 올리고 묶음을 지운다)
//==============================================================================
export function ungroup(data, layout, nameList) {
	let result = data;
	const selection = [];
	const currentLayout = new layout.constructor();
	for (const name of nameList) {
		currentLayout.setData(result);
		const object = currentLayout.findObject(name);
		const childNameList = [...currentLayout.getChildNameList(name)];
		if (childNameList.length === 0) {
			continue;
		}
		result = reparent(result, currentLayout, childNameList, object.parent !== undefined ? object.parent : null, null);
		selection.push(...childNameList.map((childName) => "object:" + childName));
		if (!isShapedObject(object)) {
			result = { ...result, objects: result.objects.filter((entry) => entry.name !== name) };
		}
	}
	return { data: result, selection: selection.length > 0 ? selection : nameList.map((name) => "object:" + name) };
}

//==============================================================================
// 보이기와 숨기기. (보이는 것은 처음 값이라 칸을 지운다)
//==============================================================================
export function setVisible(data, nameList, isVisible) {
	const nameSet = new System.Set(nameList);
	return { ...data, objects: readList(data, "objects").map((object) => nameSet.has(object.name) && (object.isVisible !== false) !== isVisible ? writeValue(object, ["isVisible"], isVisible ? undefined : false) : object) };
}

//==============================================================================
// 재질 입히기.
//==============================================================================
export function assignMaterial(data, nameList, materialName) {
	const nameSet = new System.Set(nameList);
	return { ...data, objects: readList(data, "objects").map((object) => nameSet.has(object.name) && (object.mesh !== undefined || object.model !== undefined) && object.material !== materialName ? writeValue(object, ["material"], materialName !== null ? materialName : undefined) : object) };
}

//==============================================================================
// 쓰는 물체가 있는 재질인지.
//==============================================================================
export function countMaterialUsers(data, materialName) {
	return readList(data, "objects").filter((object) => readObjectMaterialNames(object).includes(materialName)).length;
}

export function removeMaterial(data, materialName) {
	const objects = readList(data, "objects").map((object) => {
		let result = object.material === materialName ? writeValue(object, ["material"], undefined) : object;
		if (System.Array.isArray(object.drawableMaterials) && object.drawableMaterials.some((entry) => entry.material === materialName)) {
			const entryList = object.drawableMaterials.filter((entry) => entry.material !== materialName);
			result = writeValue(result, ["drawableMaterials"], entryList.length > 0 ? entryList : undefined);
		}
		return mapFoliageLevels(result, (level) => level.material === materialName ? writeValue(level, ["material"], undefined) : level);
	});
	return { ...data, objects: objects, materials: readList(data, "materials").filter((material) => material.name !== materialName) };
}

//==============================================================================
// 번호표가 아직 있는 것만. (되돌린 뒤에도 고른 것이 어긋나지 않게)
//==============================================================================
export function filterSelection(data, layout, selection) {
	return selection.filter((id) => {
		const { kind, key } = parseId(id);
		return kind === "sun" || (kind === "material" ? readList(data, "materials").some((material) => material.name === key) : readPlacement(data, layout, id, () => null) !== null);
	});
}

