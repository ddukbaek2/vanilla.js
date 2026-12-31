//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { isSameSceneValue, joinScenePath, readObjectMaterialNames, readPartLightmapName, readSceneDirectory, readTerrainLayers, SCENE3D_KIND, SCENE3D_VERSION, TERRAIN_LAYER_TEXTURE_NAME_LIST, writeSceneText } from "../../src/graphics3d/scene3ddocument.js";
import { isGroundObject, mapFoliageLevels, NameMaker, readList, readTextureNameList, readTexturePath, readWholeFileTable } from "./scenedata.js";
import { attach, convertFitObjects, convertReference, mapCameras, readAttachedIdList } from "./sceneedits.js";
import { readFileName, SCENE_FILE_SUFFIX } from "./scenefile.js";


//==============================================================================
// 프리팹을 짓고 푸는 일. (문서를 받아 고친 문서와 파일의 글을 돌려준다, 엔진과 화면은 모른다)
// - 프리팹은 물체와 재질만 든 씬 파일이다. 놓은 물체에는 그 경로와 자리, 보임, 태그, 사용자 데이터만 남는다.
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const PLACED_NAME_LIST = ["position", "rotation", "scale", "isVisible", "editor"]; // 파일에 넣지 않고 놓은 물체에 남기는 칸.
const LEFT_NAME_LIST = ["parent", "isSlot", "lightmapName", "lightmapNames", "editor"]; // 파일에도 놓은 물체에도 옮기지 않는 칸. (parent 는 따로 적는다)
const TRANSFORM_NAME_LIST = ["position", "rotation", "scale"];


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 지형의 파일과 레이어 그림의 경로 바꾸기.
//==============================================================================
function convertTerrainPaths(terrain, convertPath) {
	const convertLayer = (layer) => {
		const result = { ...layer };
		TERRAIN_LAYER_TEXTURE_NAME_LIST.filter((name) => typeof layer[name] === "string").forEach((name) => {
			result[name] = convertPath(layer[name]);
		});
		return result;
	};
	return { ...terrain, file: convertPath(terrain.file), ...(terrain.layers !== undefined ? { layers: readTerrainLayers(terrain).map(convertLayer) } : {}) };
}

//==============================================================================
// 프리팹 파일의 이름과 물체의 이름.
//==============================================================================
export function composePrefabFileName(objectName) {
	return objectName.replace(/[\\/:*?"<>|#%]/g, "_") + SCENE_FILE_SUFFIX;
}

export function readPrefabName(path) {
	const fileName = readFileName(path);
	return fileName.toLowerCase().endsWith(SCENE_FILE_SUFFIX) ? fileName.slice(0, -SCENE_FILE_SUFFIX.length) : fileName.replace(/\.[^.]+$/, "");
}

//==============================================================================
// 고른 칸을 뺀 사본.
//==============================================================================
function hasLightmapShape(object) {
	return object.mesh !== undefined || object.model !== undefined || object.prefab !== undefined;
}

function omitNames(object, nameList) {
	return System.Object.fromEntries(System.Object.entries(object).filter(([name]) => !nameList.includes(name)));
}

function pickNames(object, nameList) {
	return System.Object.fromEntries(System.Object.entries(object).filter(([name]) => nameList.includes(name)));
}

//==============================================================================
// 폴더에서 본 경로. (joinScenePath 의 반대)
//==============================================================================
function readRelativePath(directory, path) {
	const nameList = joinScenePath("", path).split("/");
	const directoryNameList = directory.split("/").filter((name) => name !== "");
	let sharedCount = 0;
	while (sharedCount < directoryNameList.length && sharedCount < nameList.length - 1 && directoryNameList[sharedCount] === nameList[sharedCount]) {
		sharedCount += 1;
	}
	return [...directoryNameList.slice(sharedCount).map(() => ".."), ...nameList.slice(sharedCount)].join("/");
}

//==============================================================================
// 물체 하나와 딸린 것을 프리팹 파일로 뽑기. (그 자리에는 프리팹을 놓은 물체가 남는다)
// - 뿌리가 아무것도 적지 않은 빈 물체면 파일에는 딸린 것만 든다. (놓은 물체가 그 묶음이 된다)
//==============================================================================
/**
 * @param { object } data - 씬 문서.
 * @param { SceneLayout } layout - 그 짜임.
 * @param { string } rootName - 뽑을 물체.
 * @param { string } path - 프리팹 파일의 경로. (씬 파일의 폴더에서 본 자리)
 * @returns { { data: object, text: string } } 고친 문서와 파일의 글.
 */
export function createPrefab(data, layout, rootName, path) {
	const directory = readSceneDirectory(path);
	const root = layout.findObject(rootName);
	const branchNameSet = new System.Set(layout.readBranchNameList(rootName));
	const isRootLifted = branchNameSet.size > 1 && System.Object.keys(omitNames(root, ["name", ...PLACED_NAME_LIST, ...LEFT_NAME_LIST])).length === 0;
	const convertPath = (convertedPath) => readRelativePath(directory, convertedPath);
	const objects = readList(data, "objects").filter((object) => branchNameSet.has(object.name) && !(isRootLifted && object === root)).map((object) => {
		const { name, ...rest } = omitNames(object, object === root ? [...PLACED_NAME_LIST, ...LEFT_NAME_LIST] : LEFT_NAME_LIST);
		const result = { name: name };
		if (object !== root && !(isRootLifted && object.parent === rootName)) {
			result.parent = object.parent;
		}
		System.Object.assign(result, rest);
		for (const fileName of ["model", "prefab"]) {
			if (typeof result[fileName] === "string") {
				result[fileName] = convertPath(result[fileName]);
			}
		}
		if (result.terrain !== undefined) {
			result.terrain = convertTerrainPaths(result.terrain, convertPath);
		}
		if (result.foliage !== undefined) {
			result.foliage = { ...result.foliage, file: convertPath(result.foliage.file) };
			return mapFoliageLevels(result, (level) => level.model !== undefined ? { ...level, model: convertPath(level.model) } : level);
		}
		return result;
	});
	const usedNameSet = new System.Set(objects.flatMap(readObjectMaterialNames));
	const materials = readList(data, "materials").filter((material) => usedNameSet.has(material.name)).map((material) => {
		const result = { ...material };
		for (const name of readTextureNameList(material)) {
			const texturePath = convertPath(readTexturePath(material[name]));
			result[name] = typeof material[name] === "string" ? texturePath : { ...material[name], file: texturePath };
		}
		return result;
	});
	const file = { kind: SCENE3D_KIND, version: SCENE3D_VERSION, name: readPrefabName(path), ...(data.colorSpace !== undefined ? { colorSpace: data.colorSpace } : {}), materials: materials, objects: objects };
	const placedObject = { name: rootName, ...(root.parent !== undefined ? { parent: root.parent } : {}), prefab: path, ...pickNames(root, PLACED_NAME_LIST) };
	// 구운 라이트맵은 구울 때의 이름으로 찾는다.
	const lightmapNames = {};
	for (const object of typeof data.lightmap === "string" ? readList(data, "objects").filter((entry) => branchNameSet.has(entry.name) && hasLightmapShape(entry)) : []) {
		lightmapNames[object.name] = object.lightmapName !== undefined ? object.lightmapName : object.name;
		System.Object.entries(object.lightmapNames !== undefined ? object.lightmapNames : {}).forEach(([partName, bakedName]) => {
			lightmapNames[`${object.name}/${partName}`] = bakedName;
		});
	}
	if (System.Object.keys(lightmapNames).length > 0) {
		placedObject.lightmapNames = lightmapNames;
	}
	// 안으로 들어간 물체에 달린 카메라와 반사 프로브는 놓은 물체에 단다. (프리팹에는 물체와 재질만 든다)
	const attachedData = attach(data, layout, System.Array.from(branchNameSet).filter((name) => name !== rootName).flatMap((name) => readAttachedIdList(data, name)), rootName);
	const nextData = { ...attachedData, objects: readList(data, "objects").filter((object) => object === root || !branchNameSet.has(object.name)).map((object) => object === root ? placedObject : object) };
	// 안으로 들어간 물체에 맞추던 카메라는 프리팹 전체에 맞춘다.
	const goneNameTable = new System.Map(System.Array.from(branchNameSet, (name) => [name, undefined]));
	return { data: mapCameras(nextData, (camera) => camera.fit !== undefined && camera.fit.object !== undefined && convertReference(camera.fit.object, data, goneNameTable) === undefined ? { ...camera, fit: { ...camera.fit, object: rootName } } : camera), text: writeSceneText(file) };
}

//==============================================================================
// 그 경로에 두면 자신을 품게 되는 프리팹인지. (안의 프리팹까지 살핀다)
//==============================================================================
/**
 * @param { object } prefab - 읽은 프리팹. (readPrefabBytes)
 * @param { Function } readPrefab - (경로) => 읽은 프리팹 | null.
 * @returns { boolean } 자신을 품으면 true.
 */
export function isPrefabLooped(prefab, readPrefab) {
	return readWholeFileTable(prefab, (path) => path !== prefab.file ? readPrefab(path) : null).has(prefab.file);
}

//==============================================================================
// 놓은 프리팹을 풀어 보통 물체로. (한 층만 푼다, 안의 프리팹은 프리팹으로 남는다)
// - 파일의 맨 위 물체가 하나이고 제자리에 있으면 놓은 물체와 하나로 합친다. 그래서 만들었다 바로 풀면 앞의 짜임 그대로다.
// - 재질은 문서로 옮긴다. 이름과 값이 같은 것이 있으면 그것을 쓰고, 이름만 같으면 번호를 붙인다.
//==============================================================================
/**
 * @param { object } data - 씬 문서.
 * @param { string } name - 놓은 물체.
 * @param { object } prefab - 그 프리팹. (readPrefabBytes)
 * @returns { object } 고친 문서.
 */
export function unpackPrefab(data, name, prefab) {
	const objects = readList(data, "objects");
	const placedObject = objects.find((object) => object.name === name);
	const topList = prefab.objects.filter((object) => object.parent === undefined);
	const mergedObject = topList.length === 1 && TRANSFORM_NAME_LIST.every((entry) => topList[0][entry] === undefined) && topList[0].isVisible !== false ? topList[0] : null;

	const materials = [...readList(data, "materials")];
	const materialNameMaker = new NameMaker(materials);
	const materialNameTable = new System.Map();
	const usedNameSet = new System.Set(prefab.objects.flatMap(readObjectMaterialNames));
	for (const material of prefab.materials) {
		if (!usedNameSet.has(material.name)) {
			continue;
		}
		const originalName = material.name.slice(prefab.file.length + 1);
		const moved = { ...material, name: originalName };
		// 앞서 풀며 번호를 붙인 것도 같은 것으로 친다.
		const known = materials.find((entry) => (entry.name === originalName || entry.name.startsWith(originalName + " ")) && isSameSceneValue({ ...entry, name: originalName }, moved));
		if (known === undefined) {
			moved.name = materialNameMaker.make(originalName);
			materials.push(moved);
		}
		materialNameTable.set(material.name, known !== undefined ? known.name : moved.name);
	}
	const convertMaterials = (object) => {
		const result = { ...object };
		if (materialNameTable.has(object.material)) {
			result.material = materialNameTable.get(object.material);
		}
		if (System.Array.isArray(object.drawableMaterials)) {
			result.drawableMaterials = object.drawableMaterials.map((entry) => materialNameTable.has(entry.material) ? { ...entry, material: materialNameTable.get(entry.material) } : entry);
		}
		return mapFoliageLevels(result, (level) => materialNameTable.has(level.material) ? { ...level, material: materialNameTable.get(level.material) } : level);
	};

	const nameMaker = new NameMaker(objects);
	const nameTable = new System.Map(prefab.objects.map((object) => [object.name, object === mergedObject ? name : nameMaker.make(object.name)]));
	const placedValues = omitNames(placedObject, ["name", "parent", "prefab", "streaming", "lightmapName", "lightmapNames"]);
	const rootObject = { name: name, ...(placedObject.parent !== undefined ? { parent: placedObject.parent } : {}) };
	const innerList = [];
	for (const object of prefab.objects) {
		const { name: innerName, parent, ...rest } = convertMaterials(object);
		if (rest.foliage !== undefined && nameTable.has(rest.foliage.surface)) {
			rest.foliage = { ...rest.foliage, surface: nameTable.get(rest.foliage.surface) };
		}
		// 구울 때의 이름을 옮긴다. (안의 프리팹은 그 안쪽의 이름까지)
		const lightmap = typeof data.lightmap === "string" && hasLightmapShape(object) ? { lightmapName: readPartLightmapName(placedObject, innerName) } : {};
		const innerNameList = object.prefab !== undefined && lightmap.lightmapName !== undefined && placedObject.lightmapNames !== undefined ? System.Object.entries(placedObject.lightmapNames).filter(([partName]) => partName.startsWith(innerName + "/")) : [];
		if (innerNameList.length > 0) {
			lightmap.lightmapNames = System.Object.fromEntries(innerNameList.map(([partName, bakedName]) => [partName.slice(innerName.length + 1), bakedName]));
		}
		if (object === mergedObject) {
			System.Object.assign(rootObject, rest, lightmap);
		}
		else {
			innerList.push({ name: nameTable.get(innerName), parent: parent !== undefined ? nameTable.get(parent) : name, ...rest, ...lightmap });
		}
	}
	const innerLightBaking = rootObject.lightBaking;
	System.Object.assign(rootObject, isGroundObject(rootObject) ? omitNames(placedValues, ["rotation", "scale"]) : placedValues); // 지형과 뿌리기는 옮기기만 한다.
	if (innerLightBaking !== undefined && placedValues.lightBaking !== undefined) {
		// 놓은 물체에서 안으로 이어지는 것은 스태틱뿐이고, 안의 물체가 정한 것이 먼저다.
		const { isStatic } = placedValues.lightBaking;
		rootObject.lightBaking = { ...(isStatic !== undefined ? { isStatic: isStatic } : {}), ...innerLightBaking };
	}
	const nextData = { ...data, objects: objects.flatMap((object) => object === placedObject ? [rootObject, ...innerList] : [object]) };
	if (materials.length > readList(data, "materials").length) {
		nextData.materials = materials;
	}
	return convertFitObjects(nextData, data, new System.Map(System.Array.from(nameTable, ([innerName, nextName]) => [name + "/" + innerName, nextName])));
}
