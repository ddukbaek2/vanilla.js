//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Matrix4 } from "../base/matrix4.js";
import { LightBakeScene } from "./lightbakescene.js";
import { isAbsolutePath, joinScenePath } from "./scene3ddocument.js";
import { readModelVertices } from "./scene3dfoliage.js";
import { createSceneGeometry } from "./scene3dsettings.js";
import { SceneError3D } from "./sceneerror3d.js";
import { LitMaterial } from "./litmaterial.js";
import { MeshBuilder } from "./toon/meshbuilder.js";
import { ToonMaterial } from "./toon/toonmaterial.js";


//==============================================================================
// 씬의 물체를 구울 장면으로 옮기기. (안쪽용, Scene3D.createLightBakeScene 이 부른다, 러스트 판 src/graphics3d/scene3dlightbake.rs 와 같은 차례)
// - 도형과 뼈대 없는 .glb 모형은 라이트맵을 받는다. 뼈대나 모프가 있는 모형(기본 자세로), FBX 와 다른 곳의 주소로 적은 모형, 지형은 빛을 막고 튕기기만 한다. (도구가 두 번째 UV 를 넣은 파일을 새로 쓰지 못하거나 라이트맵을 받지 않는 것)
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const TERRAIN_CELL_LIMIT = 128; // 지형을 굽기용 세모로 옮길 때 한 변의 칸 수의 상한. (그림자와 튕긴 빛에는 이만하면 된다)
const IMAGE_FILE_PATTERN = /\.(png|jpe?g)$/i; // 굽는 도구가 푸는 그림.
const GLB_FILE_PATTERN = /\.(glb|vrm)$/i;
const TERRAIN_BASE_COLOR = [0.5, 0.5, 0.5]; // 지형의 레이어 그림은 GPU 에 있어 되읽지 않는다.


//==============================================================================
// 자리와 세모에서 매끈한 노멀 짓기. (넓은 세모가 더 크게 든다)
//==============================================================================
function createSmoothNormals(positions, indices) {
	const normals = new System.Float32Array(positions.length);
	for (let index = 0; index + 2 < indices.length; index += 3) {
		const [first, second, third] = [indices[index] * 3, indices[index + 1] * 3, indices[index + 2] * 3];
		const [ax, ay, az] = [0, 1, 2].map((axis) => positions[second + axis] - positions[first + axis]);
		const [bx, by, bz] = [0, 1, 2].map((axis) => positions[third + axis] - positions[first + axis]);
		const normal = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
		for (const vertex of [first, second, third]) {
			for (let axis = 0; axis < 3; ++axis) {
				normals[vertex + axis] += normal[axis];
			}
		}
	}
	return normals;
}

//==============================================================================
// 도형을 구울 장면에 넣을 배열로.
//==============================================================================
/**
 * @param { object } geometry - 도형. (createSceneGeometry 가 지은 것)
 * @returns { object } MeshBuilder.readArrays 의 배열 묶음.
 */
function createArrays(geometry) {
	const builder = new MeshBuilder();
	builder.addPart(geometry, Matrix4.createIdentity(), "#ffffff", { hasOutline: false });
	return builder.readArrays();
}

//==============================================================================
// 지형의 윗면. (칸을 솎고, 구멍 난 칸은 뺀다)
//==============================================================================
function createTerrainGeometry(terrainData) {
	const cellCount = terrainData.getResolution() - 1;
	const step = System.Math.max(1, System.Math.ceil(cellCount / TERRAIN_CELL_LIMIT));
	const lineList = [];
	for (let line = 0; line < cellCount; line += step) {
		lineList.push(line);
	}
	lineList.push(cellCount);
	const positions = [];
	for (const row of lineList) {
		for (const column of lineList) {
			positions.push(column * terrainData.getCellWidth(), terrainData.getHeight(column, row), row * terrainData.getCellDepth());
		}
	}
	const holes = terrainData.getHoles();
	const isHole = (firstColumn, firstRow) => {
		if (holes === null) {
			return false;
		}
		for (let row = firstRow; row < System.Math.min(firstRow + step, cellCount); ++row) {
			for (let column = firstColumn; column < System.Math.min(firstColumn + step, cellCount); ++column) {
				if (holes[row * cellCount + column] === 0) {
					return false;
				}
			}
		}
		return true;
	};
	const indices = [];
	const lineCount = lineList.length;
	for (let row = 0; row + 1 < lineCount; ++row) {
		for (let column = 0; column + 1 < lineCount; ++column) {
			if (isHole(lineList[column], lineList[row])) {
				continue;
			}
			const corner = row * lineCount + column;
			indices.push(corner, corner + lineCount, corner + 1, corner + 1, corner + lineCount, corner + lineCount + 1);
		}
	}
	return { positions: positions, normals: createSmoothNormals(positions, indices), indices: indices };
}

//==============================================================================
// 씬의 재질에서 굽는 도구가 읽을 그림의 자리. (.png 와 .jpg, 다른 꼴이나 다른 곳의 주소면 적지 않는다)
//==============================================================================
function readTextureOptions(material) {
	const result = {};
	for (const [name, optionName] of [["baseColorTexture", "baseColorTextureFile"], ["emissiveTexture", "emissiveTextureFile"]]) {
		const value = material !== undefined ? material[name] : undefined;
		const file = typeof value === "string" ? value : value !== null && value !== undefined ? value.file : undefined;
		if (typeof file === "string" && IMAGE_FILE_PATTERN.test(file) && !isAbsolutePath(file)) {
			result[optionName] = joinScenePath("", file);
		}
	}
	return result;
}

//==============================================================================
// 모형 파일의 색을 모두 이어받는 재질인지. (바운스에 드는 바탕색, 빛남, 불투명도를 하나도 덮지 않은 것)
//==============================================================================
function isColorFollowed(material) {
	return material !== undefined && material.isMaterialFollowed === true && ["baseColorFactor", "baseColorTexture", "emissiveFactor", "emissiveTexture", "opacity"].every((name) => material[name] === undefined || material[name] === null);
}

//==============================================================================
// 뼈대도 모프도 없는 모형인지. (굽는 도구가 읽는 것, 뼈대 없는 메시에는 엔진이 제 노드 하나에 매인 스킨을 붙인다)
//==============================================================================
function isStaticModel(model) {
	const skinList = model.getSkinList();
	return model.getDrawableList().every(({ meshDescription }) => {
		const { jointNodeIndices } = skinList[meshDescription.skinIndex];
		return jointNodeIndices.length === 1 && jointNodeIndices[0] === meshDescription.nodeIndex && meshDescription.morphTargets.length === 0;
	});
}

//==============================================================================
// 구울 장면 짓기.
//==============================================================================
/**
 * @param { Array<object> } entryList - 구울 물체. { lightmapName, name, data, matrix, options, model(기본 자세), terrainData, lightBaking }.
 * @param { Array<object> } materials - 씬의 재질.
 * @returns { LightBakeScene } 물체를 넣은 장면. (빛과 설정은 Scene3D 가 넣는다)
 * @private
 */
export function createSceneLightBake(entryList, materials) {
	const bakeScene = new LightBakeScene();
	const nameSet = new System.Set();
	const modelFileSet = new System.Set();
	for (const { lightmapName, name, data, matrix, options, model, terrainData, lightBaking } of entryList) {
		if (nameSet.has(lightmapName)) {
			throw new SceneError3D("lightmapNameRepeated", `Scene3D: 구울 때의 이름 "${lightmapName}" 이(가) 겹친다. (물체 ${name}, 다시 구우려면 lightmapName 을 지우거나 다르게 적는다)`, { nameList: [lightmapName, name] });
		}
		nameSet.add(lightmapName);
		const bakeOptions = {
			isLightmapStatic: true, cullMode: options.cullMode,
			...(lightBaking.lightmapScale !== undefined && lightBaking.lightmapScale !== null ? { lightmapScale: lightBaking.lightmapScale } : {}),
			receivesLightmap: lightBaking.receivesLightmap !== false, stitchesLightmapSeams: lightBaking.stitchesLightmapSeams !== false,
		};
		if (terrainData !== null) {
			bakeScene.addMesh(lightmapName, createArrays(createTerrainGeometry(terrainData)));
			bakeScene.addObject(lightmapName, lightmapName, matrix, { ...bakeOptions, material: new LitMaterial({ baseColorFactor: TERRAIN_BASE_COLOR }), receivesLightmap: false });
			continue;
		}
		const hasMaterial = typeof data.material === "string";
		const material = options.material !== undefined ? options.material : null;
		const materialSettings = hasMaterial ? materials.find((entry) => entry.name === data.material) : undefined;
		const textureOptions = readTextureOptions(materialSettings);
		if (model === null) {
			bakeScene.addMesh(lightmapName, createArrays(createSceneGeometry(data.mesh)));
			bakeScene.addObject(lightmapName, lightmapName, matrix, { ...bakeOptions, ...textureOptions, material: material });
			continue;
		}
		if (GLB_FILE_PATTERN.test(data.model) && !isAbsolutePath(data.model) && isStaticModel(model)) {
			// 재질을 바꾸지 않았거나 툰으로 바꿨거나 색을 덮지 않고 이어받으면 파일의 재질과 그림을 그대로 쓴다. (툰은 모형 파일의 바탕색을 이어받는다)
			const isFileMaterialUsed = !hasMaterial || material instanceof ToonMaterial || isColorFollowed(materialSettings);
			if (!modelFileSet.has(data.model)) {
				modelFileSet.add(data.model);
				bakeScene.addMeshFile(data.model, joinScenePath("", data.model));
			}
			bakeScene.addObject(lightmapName, data.model, matrix, isFileMaterialUsed ? bakeOptions : { ...bakeOptions, ...textureOptions, material: material });
			continue;
		}
		const { positions, indices } = readModelVertices(model);
		const drawableList = model.getDrawableList();
		const bounceMaterial = material === null && drawableList.length > 0 ? drawableList[0].material : material;
		bakeScene.addMesh(lightmapName, createArrays({ positions: positions, normals: createSmoothNormals(positions, indices), indices: indices }));
		bakeScene.addObject(lightmapName, lightmapName, matrix, { ...bakeOptions, material: bounceMaterial, receivesLightmap: false });
	}
	return bakeScene;
}
