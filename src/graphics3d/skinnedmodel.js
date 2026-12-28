//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { checkAccessorByteSize, checkGltfModel, checkIndexRange, checkNodeHierarchy } from "./modelfilecheck.js";
import { Matrix4 } from "../base/matrix4.js";
import { Quaternion } from "../base/quaternion.js";
import { CUBIC_SPLINE_GROUP_COUNT, sampleCubicSpline } from "./cubicspline.js";
import { retargetFbxMorphChannel, splitFbxMorphTargets } from "./fbxblendshape.js";
import { FbxLoader } from "./fbxloader.js";
import { mapFbxNodeNames, retargetFbxChannels } from "./fbxpivot.js";
import { LitMaterial } from "./litmaterial.js";
import { readContextLossCount, SkinnedModelAsset } from "./skinnedmodelasset.js";
import { readEngineColorSpace } from "../core/graphic/colorspace.js";
import { attachConstantAttributes, attachVertexColors, CONSTANT_ATTRIBUTE_BYTE_COUNT, createConstantAttributeBuffer, createDrawableMesh, createOutlineShellData, encodeVertexColors, readJointBounds, readMorphReach, readVertexColors, syncDrawableMesh, writeModelBounds, writePoseBounds } from "./skinnedmodelmesh.js";
import { ATTRIBUTE_LOCATIONS_3D, readUvData } from "./renderer3d.js";
import { isResponseSuccess } from "../resource/responsecheck.js";
import { readGltfSurfaceDescription } from "./surfacedescription.js";
import { readSkinBindScale } from "./toon/glbmeshreader.js";
import { isMtoonOutlined, readMtoonDescription, readMtoonMaterials } from "./toon/mtoonmaterial.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================

// 스킨 모형 꼭짓점 어트리뷰트 이름. (엔진 표준 꼴의 vertexUv 와 옛 꼴의 vertexTextureCoordinate, 정점 셰이더가 이 이름으로 읽는다)
const SKINNED_VERTEX_ATTRIBUTE_NAME_LIST = System.Object.freeze(["vertexPosition", "vertexNormal", "vertexUv", "vertexTextureCoordinate", "vertexJoints", "vertexWeights"]);

// 정수 어트리뷰트 타입. (WebGL2 getActiveAttrib 의 type, INT 0x1404, UNSIGNED_INT 0x1405, INT_VEC2 ~ 4 0x8b53 ~ 0x8b55, UNSIGNED_INT_VEC2 ~ 4 0x8dc6 ~ 0x8dc8)
const INTEGER_ATTRIBUTE_TYPE_LIST = System.Object.freeze([0x1404, 0x1405, 0x8b53, 0x8b54, 0x8b55, 0x8dc6, 0x8dc7, 0x8dc8]);

// GLB 청크 타입.
const GLB_CHUNKTYPE_JSON = 0x4e4f534a;
const GLB_CHUNKTYPE_BINARY = 0x004e4942;

// 컴포넌트 타입별 배열 생성자.
const COMPONENT_ARRAY_TABLE = {
	5120: System.Int8Array,
	5121: System.Uint8Array,
	5122: System.Int16Array,
	5123: System.Uint16Array,
	5125: System.Uint32Array,
	5126: System.Float32Array,
};

// 어트리뷰트 타입별 컴포넌트 수.
const TYPE_COMPONENT_COUNT_TABLE = {
	SCALAR: 1,
	VEC2: 2,
	VEC3: 3,
	VEC4: 4,
	MAT4: 16,
};

// 정규화 정수(normalized 접근자)를 실수로 바꿀 때 나눌 수. (glTF 명세의 공식, 부호 있는 것은 max(c / 127, -1) 처럼 -1 아래를 자름)
const NORMALIZED_DIVISOR_TABLE = {
	5120: 127,
	5121: 255,
	5122: 32767,
	5123: 65535,
};

// 읽을 줄 아는 glTF 확장. (extensionsRequired 에 이 밖의 것이 있으면 읽지 않고 오류를 던진다)
// - KHR_mesh_quantization: 꼭짓점 속성을 정수로 담은 것. (위치는 노드 변환이나 inverseBindMatrices 가, 텍스처 좌표는 KHR_texture_transform 이 되풀이를 맡는다)
// - KHR_texture_transform: 텍스처 좌표의 offset, rotation, scale. (재질의 바탕 텍스처 것을 텍스처 좌표에 구워 넣는다)
const SUPPORTED_EXTENSION_LIST = ["KHR_mesh_quantization", "KHR_texture_transform"];

// 아직 읽지 못하는 필수 압축 확장의 오류 글.
const UNSUPPORTED_EXTENSION_MESSAGE_TABLE = {
	EXT_meshopt_compression: "SkinnedModel: required extension EXT_meshopt_compression (meshopt compression) is not supported yet. (KHR_mesh_quantization without compression is supported)",
	KHR_draco_mesh_compression: "SkinnedModel: required extension KHR_draco_mesh_compression (Draco compression) is not supported. (KHR_mesh_quantization without compression is supported)",
};

// 모프 타깃 텍스처 가로 크기. (정점 델타를 실수 텍스처에 행 단위로 적재, 버텍스 셰이더가 gl_VertexID 로 조회)
const MORPH_TEXTURE_WIDTH = 2048;

// glTF 애니메이션 채널 경로. (이 밖의 경로는 버린다)
const ANIMATION_PATH_SET = new System.Set(["translation", "rotation", "scale", "weights"]);

// glTF 애니메이션 보간 종류. (적히지 않았거나 이 밖의 것은 명세의 기본값 LINEAR 로 본다)
const ANIMATION_INTERPOLATION_SET = new System.Set(["LINEAR", "STEP", "CUBICSPLINE"]);

// 드로어블당 모프 타깃 최대 개수. (셰이더 유니폼 배열 크기와 일치)
export const MORPH_TARGET_MAXIMUM = 96;


//==============================================================================
// 전역 변수 목록.
//==============================================================================
// 받는 중인 자산. ({ webGL2RenderingContext, assetKey, shaderProgram, promise }, 같은 파일을 함께 받으면 한 번만 풀고 올린다)
const pendingAssetLoadSet = new System.Set();


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 렌더러가 빌려 주는 셰이더 프로그램 읽기. (렌더러 없이 읽으면 null)
//==============================================================================
/**
 * @param { SkinnedModelRenderer | null } skinnedModelRenderer 읽기 함수가 받은 렌더러.
 * @returns { ShaderProgram | null } 렌더러의 셰이더 프로그램.
 */
function readRendererShaderProgram(skinnedModelRenderer) {
	return skinnedModelRenderer !== null ? skinnedModelRenderer.getShaderProgram() : null;
}

//==============================================================================
// 나눠 쓸 수 있는 받는 중인 자산 찾기. (같은 셰이더 프로그램으로 받는 것이 먼저, 렌더러 없이 받을 때는 어느 렌더러로 받는 것이든, 렌더러로 받을 때는 렌더러 없이 받는 것도)
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext WebGL2 렌더링 컨텍스트.
 * @param { string } assetKey 정규화한 자산 키.
 * @param { ShaderProgram | null } shaderProgram 받으려는 셰이더 프로그램. (렌더러 없이 받으면 null)
 * @returns { Promise<SkinnedModel> | null } 첫 모델 프로미스. (없으면 null)
 */
function findPendingAssetLoad(webGL2RenderingContext, assetKey, shaderProgram) {
	let foundPromise = null;
	for (const pendingLoad of pendingAssetLoadSet) {
		if (pendingLoad.assetKey !== assetKey || pendingLoad.webGL2RenderingContext !== webGL2RenderingContext) {
			continue;
		}
		if (pendingLoad.shaderProgram === shaderProgram) {
			return pendingLoad.promise;
		}
		if (foundPromise === null && (shaderProgram === null || pendingLoad.shaderProgram === null)) {
			foundPromise = pendingLoad.promise;
		}
	}
	return foundPromise;
}

//==============================================================================
// 인스턴스 노드 만들기. (원형 노드를 베끼고 포즈 칸은 따로, 이름, 자식, 바인드 값은 나눠 쓴다)
//==============================================================================
function createInstanceNode(templateNode) {
	return {
		...templateNode,
		currentTranslation: templateNode.currentTranslation.slice(),
		currentScale: templateNode.currentScale.slice(),
		worldMatrix: templateNode.worldMatrix.clone(),
	};
}

//==============================================================================
// 인스턴스 스킨 만들기. (조인트와 역바인드 행렬은 나눠 쓰고 조인트 행렬 배열은 따로)
//==============================================================================
function createInstanceSkin(templateSkin) {
	return {
		...templateSkin,
		jointMatrixArray: new System.Float32Array(templateSkin.jointMatrixArray.length),
	};
}

//==============================================================================
// 인스턴스 드로어블 만들기. (버퍼, 버텍스 어레이, 메시 서술, 모프 타깃, 머티리얼 원형은 나눠 쓰고 모프 가중치와 와이어프레임 버퍼와 공통 길의 모형은 따로)
//==============================================================================
function createInstanceDrawable(templateDrawable, constantAttributeBuffer, probeBounds) {
	const drawable = {
		...templateDrawable,
		wireframeIndexBuffer: null,
		wireframeIndexCount: 0,
		wireframeIndexComponentType: 0,
		morphWeights: new System.Float32Array(templateDrawable.morphWeights),
		isMorphTextureShared: templateDrawable.morphTexture !== null,
		isMorphDirty: false,
	};
	drawable.mesh = createDrawableMesh(drawable, constantAttributeBuffer, readUvComponentCount(drawable.meshDescription), probeBounds);
	drawable.mesh.attachBody = (webGL2RenderingContext) => {
		attachDrawableAttributes(webGL2RenderingContext, drawable, readStandardVertexAttributeList());
		attachConstantAttributes(webGL2RenderingContext, constantAttributeBuffer);
		if (drawable.mesh.hasVertexColor) {
			attachVertexColors(webGL2RenderingContext, drawable.vertexBufferList[drawable.vertexBufferList.length - 1]);
		}
	};
	drawable.mesh.attachOutline = (webGL2RenderingContext) => {
		attachOutlineShell(webGL2RenderingContext, drawable, drawable.outlineBuffer, drawable.outlineIndexBuffer, constantAttributeBuffer);
	};
	syncDrawableMesh(drawable);
	return drawable;
}

//==============================================================================
// 노드의 쉬는 월드 행렬. (바인드 값의 자리, 돌림, 크기를 뿌리까지 곱한다, 애니메이션을 걸지 않은 자세의 worldMatrix 와 같다)
//==============================================================================
/**
 * @param { object[] } nodeList 노드 목록.
 * @param { number } nodeIndex 노드 번호.
 * @returns { Matrix4 }
 */
function readRestWorldMatrix(nodeList, nodeIndex) {
	let worldMatrix = Matrix4.createIdentity();
	for (let index = nodeIndex; index >= 0; index = nodeList.findIndex((node) => node.childIndices.includes(index))) {
		const node = nodeList[index];
		const matrix = Matrix4.createTranslation(node.baseTranslation[0], node.baseTranslation[1], node.baseTranslation[2]);
		matrix.multiply(Matrix4.createRotationFromQuaternion(node.baseRotation));
		matrix.scale(node.baseScale[0], node.baseScale[1], node.baseScale[2]);
		matrix.multiply(worldMatrix);
		worldMatrix = matrix;
	}
	return worldMatrix;
}

//==============================================================================
// 메시 서술의 UV 꼭짓점 수. (UV 가 없으면 0, UV 만 있으면 2, 2 번 UV 까지 꼭짓점마다 있으면 UV 와 섞어 4)
// - 툰 메시 짓기(Renderer3D.createMesh)와 같은 갈래다. 2 번 UV 는 UV 와 함께 꼭짓점 수만큼 있을 때만 싣는다.
//==============================================================================
/**
 * @param { object } meshDescription 중립 메시 서술. (textureCoordinates, secondTextureCoordinates 는 없으면 null 이나 undefined)
 * @returns { number } 0, 2, 4.
 */
function readUvComponentCount(meshDescription) {
	if (!meshDescription.textureCoordinates) {
		return 0;
	}
	const vertexCount = meshDescription.positions.length / 3;
	const secondTextureCoordinates = meshDescription.secondTextureCoordinates;
	const hasSecondUv = Boolean(secondTextureCoordinates) && secondTextureCoordinates.length >= vertexCount * 2 && meshDescription.textureCoordinates.length >= vertexCount * 2;
	return hasSecondUv ? 4 : 2;
}

// 엔진 표준 꼭짓점 꼴의 어트리뷰트 목록 담아 두기. (readStandardVertexAttributeList 가 처음 부를 때 짓는다)
let standardVertexAttributeList = null;

//==============================================================================
// 엔진 표준 꼭짓점 꼴의 어트리뷰트 목록. (Renderer3D 의 ATTRIBUTE_LOCATIONS_3D 자리, 관절은 실수 vec4)
// - 처음 부를 때 짓는다. (renderer3d.js 와 서로 가져오는 모듈이라 모듈을 읽는 때에는 그 표를 쓰지 않는다)
//==============================================================================
/**
 * @returns { object[] } { name, location, isInteger } 목록.
 */
function readStandardVertexAttributeList() {
	if (standardVertexAttributeList === null) {
		standardVertexAttributeList = System.Object.freeze(SKINNED_VERTEX_ATTRIBUTE_NAME_LIST.filter((attributeName) => ATTRIBUTE_LOCATIONS_3D[attributeName] !== undefined).map((attributeName) => {
			return System.Object.freeze({ name: attributeName, location: ATTRIBUTE_LOCATIONS_3D[attributeName], isInteger: false });
		}));
	}
	return standardVertexAttributeList;
}

//==============================================================================
// 드로어블 꼭짓점 버퍼를 지금 묶인 버텍스 어레이의 어트리뷰트로 붙이기. (번호 버퍼도 붙인다)
// - 버퍼 차례는 위치, 노멀, UV 가 있으면 UV, 관절, 가중치, 꼭짓점 색이 있으면 색이다. (uploadMeshesAndMaterials 가 지은 차례, 색은 공통 길만 읽어 attachVertexColors 가 붙인다)
// - UV 는 2 번 UV 가 있으면 (UV, 2 번 UV) 넷을 섞은 버퍼다. vertexUv 는 넷 모두, 옛 이름 vertexTextureCoordinate 는 앞의 둘을 읽는다.
// - 관절은 u16 버퍼다. 실수 어트리뷰트(vec4)면 정규화 없이 실수로, 정수 어트리뷰트(uvec4)면 정수로 읽는다.
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext
 * @param { object } drawable 드로어블. (vertexBufferList, meshDescription, indexBuffer)
 * @param { object[] } attributeList { name, location, isInteger } 목록.
 */
function attachDrawableAttributes(webGL2RenderingContext, drawable, attributeList) {
	const uvComponentCount = readUvComponentCount(drawable.meshDescription);
	const vertexBufferList = drawable.vertexBufferList;
	const bufferOffset = uvComponentCount > 0 ? 1 : 0;
	for (const attribute of attributeList) {
		const location = attribute.location;
		switch (attribute.name) {
			case "vertexPosition": {
				webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, vertexBufferList[0]);
				webGL2RenderingContext.enableVertexAttribArray(location);
				webGL2RenderingContext.vertexAttribPointer(location, 3, webGL2RenderingContext.FLOAT, false, 0, 0);
				break;
			}
			case "vertexNormal": {
				webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, vertexBufferList[1]);
				webGL2RenderingContext.enableVertexAttribArray(location);
				webGL2RenderingContext.vertexAttribPointer(location, 3, webGL2RenderingContext.FLOAT, false, 0, 0);
				break;
			}
			case "vertexUv":
			case "vertexTextureCoordinate": {
				if (uvComponentCount > 0) {
					const componentCount = attribute.name === "vertexUv" ? uvComponentCount : 2;
					webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, vertexBufferList[2]);
					webGL2RenderingContext.enableVertexAttribArray(location);
					webGL2RenderingContext.vertexAttribPointer(location, componentCount, webGL2RenderingContext.FLOAT, false, uvComponentCount * 4, 0);
				}
				break;
			}
			case "vertexJoints": {
				webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, vertexBufferList[2 + bufferOffset]);
				webGL2RenderingContext.enableVertexAttribArray(location);
				if (attribute.isInteger) {
					webGL2RenderingContext.vertexAttribIPointer(location, 4, webGL2RenderingContext.UNSIGNED_SHORT, 0, 0);
				}
				else {
					webGL2RenderingContext.vertexAttribPointer(location, 4, webGL2RenderingContext.UNSIGNED_SHORT, false, 0, 0);
				}
				break;
			}
			case "vertexWeights": {
				webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, vertexBufferList[3 + bufferOffset]);
				webGL2RenderingContext.enableVertexAttribArray(location);
				webGL2RenderingContext.vertexAttribPointer(location, 4, webGL2RenderingContext.FLOAT, false, 0, 0);
				break;
			}
			default: {
				break;
			}
		}
	}
	if (drawable.indexBuffer) {
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, drawable.indexBuffer);
	}
}

//==============================================================================
// 바깥선 껍데기를 지금 묶인 버텍스 어레이에 붙이기. (자리와 미는 쪽과 번호는 껍데기의 버퍼, UV 와 관절과 가중치는 몸의 버퍼)
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext
 * @param { object } drawable 드로어블. (vertexBufferList, meshDescription)
 * @param { WebGLBuffer } outlineBuffer 꼭짓점마다 [바탕 자리 3, 미는 쪽 3].
 * @param { WebGLBuffer } outlineIndexBuffer 껍데기의 번호 버퍼.
 * @param { WebGLBuffer } constantAttributeBuffer 값 하나짜리 버퍼.
 */
function attachOutlineShell(webGL2RenderingContext, drawable, outlineBuffer, outlineIndexBuffer, constantAttributeBuffer) {
	webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, outlineBuffer);
	webGL2RenderingContext.enableVertexAttribArray(ATTRIBUTE_LOCATIONS_3D.vertexPosition);
	webGL2RenderingContext.vertexAttribPointer(ATTRIBUTE_LOCATIONS_3D.vertexPosition, 3, webGL2RenderingContext.FLOAT, false, 24, 0);
	webGL2RenderingContext.enableVertexAttribArray(ATTRIBUTE_LOCATIONS_3D.vertexNormal);
	webGL2RenderingContext.vertexAttribPointer(ATTRIBUTE_LOCATIONS_3D.vertexNormal, 3, webGL2RenderingContext.FLOAT, false, 24, 12);
	const sharedAttributeList = readStandardVertexAttributeList().filter((attribute) => attribute.name !== "vertexPosition" && attribute.name !== "vertexNormal");
	attachDrawableAttributes(webGL2RenderingContext, { vertexBufferList: drawable.vertexBufferList, meshDescription: drawable.meshDescription, indexBuffer: outlineIndexBuffer }, sharedAttributeList);
	attachConstantAttributes(webGL2RenderingContext, constantAttributeBuffer);
}

//==============================================================================
// 모프 델타 텍스처 올리기. (RGBA32F, 거르기 없음)
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext
 * @param { WebGLTexture } texture
 * @param { number } width
 * @param { number } height
 * @param { Float32Array } texelData 텍셀마다 넷.
 */
function writeMorphTexture(webGL2RenderingContext, texture, width, height, texelData) {
	webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
	webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.RGBA32F, width, height, 0, webGL2RenderingContext.RGBA, webGL2RenderingContext.FLOAT, texelData);
	webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.NEAREST);
	webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.NEAREST);
	webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
	webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
	webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, null);
}

//==============================================================================
// 값 그대로 올린 색 그림인지. (그림이 있고 isColorData 를 켜지 않은 것, 파일의 sRGB 값이 RGBA8 텍스처에 그대로 든다)
//==============================================================================
/**
 * @param { object | null } imageDescription 이미지 서술.
 * @returns { boolean } 셰이더가 풀어야 하면 true.
 */
function isEncodedColorImage(imageDescription) {
	return Boolean(imageDescription) && imageDescription.isColorData !== true;
}

//==============================================================================
// FBX 오일러(도) → 쿼터니언. (eEulerXYZ = X 먼저 적용, 열벡터 기준 Rz x Ry x Rx 합성)
//==============================================================================
/**
 * @param { number } xDegree
 * @param { number } yDegree
 * @param { number } zDegree
 * @returns { Quaternion }
 */
export function createQuaternionFromFbxEuler(xDegree, yDegree, zDegree) {
	const degreeToRadian = System.Math.PI / 180;
	const rotationX = Quaternion.createFromEuler(xDegree * degreeToRadian, 0, 0);
	const rotationY = Quaternion.createFromEuler(0, yDegree * degreeToRadian, 0);
	const rotationZ = Quaternion.createFromEuler(0, 0, zDegree * degreeToRadian);
	const rotationZY = rotationZ.multiply(rotationY);
	const combinedRotation = rotationZY.multiply(rotationX);
	return combinedRotation;
}

//==============================================================================
// FBX 애니메이션 채널 변환. (회전 = 오일러 도 → 사전회전 합성 쿼터니언 4성분)
// - 채널마다 대상 노드 인덱스를 따로 받는다. (본 이름 매칭 리타게팅용)
//==============================================================================
/**
 * @param { object } sceneData
 * @param { Array<{ nodeIndex: number, channel: object }> } targetList 대상 노드 인덱스와 FBX 채널.
 * @returns { object[] }
 */
function convertFbxAnimationChannels(sceneData, targetList) {
	const channels = [];
	for (const { nodeIndex: targetNodeIndex, channel: fbxChannel } of targetList) {
		if (fbxChannel.path === "rotation") {
			const sourceFbxNode = sceneData.nodeList[fbxChannel.nodeIndex];
			const preRotationQuaternion = createQuaternionFromFbxEuler(sourceFbxNode.preRotationDegrees[0], sourceFbxNode.preRotationDegrees[1], sourceFbxNode.preRotationDegrees[2]);
			const keyCount = fbxChannel.times.length;
			const quaternionValues = new System.Float32Array(keyCount * 4);
			for (let keyIndex = 0; keyIndex < keyCount; ++keyIndex) {
				const eulerQuaternion = createQuaternionFromFbxEuler(fbxChannel.values[keyIndex * 3], fbxChannel.values[keyIndex * 3 + 1], fbxChannel.values[keyIndex * 3 + 2]);
				const rotationQuaternion = preRotationQuaternion.multiply(eulerQuaternion);
				quaternionValues[keyIndex * 4] = rotationQuaternion.x;
				quaternionValues[keyIndex * 4 + 1] = rotationQuaternion.y;
				quaternionValues[keyIndex * 4 + 2] = rotationQuaternion.z;
				quaternionValues[keyIndex * 4 + 3] = rotationQuaternion.w;
			}
			channels.push({ nodeIndex: targetNodeIndex, path: fbxChannel.path, times: fbxChannel.times, values: quaternionValues, interpolation: "LINEAR", cursor: 0 });
		}
		else {
			channels.push({ nodeIndex: targetNodeIndex, path: fbxChannel.path, times: fbxChannel.times, values: fbxChannel.values, interpolation: "LINEAR", cursor: 0 });
		}
	}
	return channels;
}

//==============================================================================
// 애니메이션 FBX 의 클립 이름. (채널이 있는 스택이 하나면 받은 이름 그대로, 여럿이면 "받은 이름/스택 이름")
// - 스택 이름은 FbxLoader 가 종류 꼬리를 뗀 이름이다. (비었으면 채널 있는 스택 사이의 차례 번호)
// - 받은 이름이 비었으면 스택 이름만 쓴다.
//==============================================================================
/**
 * @param { string } clipName 부르는 쪽이 준 클립 이름.
 * @param { string } stackName FBX 스택 이름. (FbxLoader 가 종류 꼬리를 뗀 이름)
 * @param { number } stackIndex 채널이 있는 스택 사이의 차례. (0 부터)
 * @param { number } stackCount 채널이 있는 스택 수.
 * @returns { string } 클립 이름.
 */
function createFbxClipName(clipName, stackName, stackIndex, stackCount) {
	if (stackCount <= 1) {
		return clipName;
	}
	const stackLabel = stackName !== "" ? stackName : `${stackIndex}`;
	return clipName !== "" ? `${clipName}/${stackLabel}` : stackLabel;
}

//==============================================================================
// 접근자 CPU 읽기. (촘촘한 배치 + 인터리브(byteStride) 배치 + 희소(sparse) 접근자 지원, GL 무관)
//==============================================================================
/**
 * @param { object } json glTF JSON.
 * @param { ArrayBuffer } binaryBuffer GLB 의 BIN 청크.
 * @param { number } accessorIndex
 * @returns { Uint8Array | Uint16Array | Uint32Array | Float32Array }
 */
export function readAccessorArray(json, binaryBuffer, accessorIndex) {
	const accessor = json.accessors[accessorIndex];
	const componentCount = TYPE_COMPONENT_COUNT_TABLE[accessor.type];
	const ArrayConstructor = COMPONENT_ARRAY_TABLE[accessor.componentType];
	checkAccessorByteSize(accessor.count, componentCount * ArrayConstructor.BYTES_PER_ELEMENT, binaryBuffer.byteLength);
	let resultArray = null;
	if (accessor.bufferView === undefined) {
		resultArray = new ArrayConstructor(accessor.count * componentCount);
	}
	else {
		const bufferView = json.bufferViews[accessor.bufferView];
		if ((bufferView.buffer || 0) !== 0) {
			throw new Error(`SkinnedModel: external buffer buffers[${bufferView.buffer}] is not supported. (only the GLB binary chunk buffers[0] is read, this includes the EXT_meshopt_compression fallback buffer)`);
		}
		const elementOffset = (bufferView.byteOffset || 0) + (accessor.byteOffset || 0);
		const tightByteSize = componentCount * ArrayConstructor.BYTES_PER_ELEMENT;
		const byteStride = bufferView.byteStride || 0;
		if (byteStride === 0 || byteStride === tightByteSize) {
			const sourceArray = new ArrayConstructor(binaryBuffer, elementOffset, accessor.count * componentCount);
			resultArray = new ArrayConstructor(sourceArray);
		}
		else {
			resultArray = new ArrayConstructor(accessor.count * componentCount);
			for (let elementIndex = 0; elementIndex < accessor.count; ++elementIndex) {
				const sourceArray = new ArrayConstructor(binaryBuffer, elementOffset + elementIndex * byteStride, componentCount);
				resultArray.set(sourceArray, elementIndex * componentCount);
			}
		}
	}

	// 희소 접근자. (인덱스 목록의 요소만 값으로 덮어쓴다, 모프 타깃 델타에 흔히 쓰인다)
	if (accessor.sparse) {
		const sparse = accessor.sparse;
		const indexBufferView = json.bufferViews[sparse.indices.bufferView];
		const IndexArrayConstructor = COMPONENT_ARRAY_TABLE[sparse.indices.componentType];
		const indexOffset = (indexBufferView.byteOffset || 0) + (sparse.indices.byteOffset || 0);
		const sparseIndices = new IndexArrayConstructor(binaryBuffer, indexOffset, sparse.count);
		const valueBufferView = json.bufferViews[sparse.values.bufferView];
		const valueOffset = (valueBufferView.byteOffset || 0) + (sparse.values.byteOffset || 0);
		const sparseValues = new ArrayConstructor(binaryBuffer, valueOffset, sparse.count * componentCount);
		for (let sparseIndex = 0; sparseIndex < sparse.count; ++sparseIndex) {
			const targetElement = sparseIndices[sparseIndex];
			for (let componentIndex = 0; componentIndex < componentCount; ++componentIndex) {
				resultArray[targetElement * componentCount + componentIndex] = sparseValues[sparseIndex * componentCount + componentIndex];
			}
		}
	}
	return resultArray;
}


//==============================================================================
// 실수로 쓰는 접근자 CPU 읽기. (위치, 노멀, 텍스처 좌표, 모프 델타, 애니메이션 값, KHR_mesh_quantization 의 정수 속성을 실수로 되풀이)
// - 정규화(normalized) 정수는 glTF 명세의 공식으로 나눈다. (부호 없는 것은 c / 255, c / 65535, 부호 있는 것은 max(c / 127, -1), max(c / 32767, -1))
// - 정규화가 아닌 정수는 값 그대로 실수로 옮긴다. (위치의 크기와 자리는 노드 변환이나 inverseBindMatrices 가, 텍스처 좌표의 것은 KHR_texture_transform 이 맡는다)
//==============================================================================
/**
 * @param { object } json glTF JSON.
 * @param { ArrayBuffer } binaryBuffer GLB 의 BIN 청크.
 * @param { number } accessorIndex
 * @returns { Float32Array } 실수 값. (실수 접근자도 새 배열)
 */
export function readFloatAccessorArray(json, binaryBuffer, accessorIndex) {
	const accessor = json.accessors[accessorIndex];
	const sourceArray = readAccessorArray(json, binaryBuffer, accessorIndex);
	const divisor = NORMALIZED_DIVISOR_TABLE[accessor.componentType];
	if (accessor.normalized !== true || divisor === undefined) {
		return new System.Float32Array(sourceArray);
	}
	const resultArray = new System.Float32Array(sourceArray.length);
	for (let valueIndex = 0; valueIndex < sourceArray.length; ++valueIndex) {
		resultArray[valueIndex] = System.Math.max(sourceArray[valueIndex] / divisor, -1);
	}
	return resultArray;
}

//==============================================================================
// 꼭짓점 색 COLOR_0 의 선형 RGBA. (꼭짓점마다 넷, VEC3 이면 A 가 1, 정수 색은 늘 정규화로 읽고, 모든 칸을 0 ~ 1 로 자른다)
// - glTF 2.0 의 뜻이다. (https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#meshes-overview "All components of each COLOR_0 accessor element MUST be clamped to [0.0, 1.0] range.")
//==============================================================================
/**
 * @param { object } json glTF JSON.
 * @param { ArrayBuffer } binaryBuffer GLB 의 BIN 청크.
 * @param { number | undefined } accessorIndex COLOR_0 접근자 번호.
 * @returns { Float32Array | null } 꼭짓점마다 넷. (없으면 null)
 */
function readVertexColorArray(json, binaryBuffer, accessorIndex) {
	if (accessorIndex === undefined) {
		return null;
	}
	const accessor = json.accessors[accessorIndex];
	const sourceArray = readAccessorArray(json, binaryBuffer, accessorIndex);
	const componentCount = TYPE_COMPONENT_COUNT_TABLE[accessor.type];
	const divisor = NORMALIZED_DIVISOR_TABLE[accessor.componentType];
	const vertexColors = new System.Float32Array(accessor.count * 4).fill(1);
	for (let vertexIndex = 0; vertexIndex < accessor.count; ++vertexIndex) {
		for (let componentIndex = 0; componentIndex < System.Math.min(4, componentCount); ++componentIndex) {
			const value = sourceArray[vertexIndex * componentCount + componentIndex];
			vertexColors[vertexIndex * 4 + componentIndex] = System.Math.max(0, System.Math.min(1, divisor !== undefined ? value / divisor : value));
		}
	}
	return vertexColors;
}

//==============================================================================
// 텍스처 정보의 KHR_texture_transform 을 텍스처 좌표에 구워 넣기. (변환이 없거나 다른 좌표 묶음의 것이면 그대로 둔다)
// - 명세의 차례대로 크기, 돌림(시계 반대, 라디안), 자리를 건다. uv' = offset + R(rotation) x (scale x uv)
//   R 은 u' = cos u + sin v, v' = -sin u + cos v 다. (명세의 GLSL 예는 부호가 반대지만 크로노스의 시험 모형 TextureTransformTest 와 공식 뷰어, three.js 가 이 방향이다)
//==============================================================================
/**
 * @param { Float32Array } textureCoordinates 꼭짓점마다 둘. (그 자리에서 바꾼다)
 * @param { object | undefined } textureInfo 재질의 텍스처 정보. { index, texCoord, extensions }
 * @param { number } texCoordIndex textureCoordinates 가 몇 번 텍스처 좌표(TEXCOORD_n)인지.
 */
function applyTextureTransform(textureCoordinates, textureInfo, texCoordIndex) {
	const transform = textureInfo && textureInfo.extensions ? textureInfo.extensions.KHR_texture_transform : undefined;
	if (!transform) {
		return;
	}
	const baseTexCoord = textureInfo.texCoord !== undefined ? textureInfo.texCoord : 0;
	const transformTexCoord = transform.texCoord !== undefined ? transform.texCoord : baseTexCoord;
	if (transformTexCoord !== texCoordIndex) {
		return;
	}
	const offset = transform.offset || [0, 0];
	const scale = transform.scale || [1, 1];
	const rotation = transform.rotation || 0;
	const cosine = System.Math.cos(rotation);
	const sine = System.Math.sin(rotation);
	for (let valueIndex = 0; valueIndex + 1 < textureCoordinates.length; valueIndex += 2) {
		const scaledU = textureCoordinates[valueIndex] * scale[0];
		const scaledV = textureCoordinates[valueIndex + 1] * scale[1];
		textureCoordinates[valueIndex] = offset[0] + cosine * scaledU + sine * scaledV;
		textureCoordinates[valueIndex + 1] = offset[1] - sine * scaledU + cosine * scaledV;
	}
}

//==============================================================================
// 꼭짓점 속성을 삼각형 꼭짓점마다 따로 풀기. (번호 차례대로 componentCount 씩 옮김, 범위 밖 번호는 0, 받은 배열과 같은 종류)
//==============================================================================
/**
 * @param { Float32Array | Uint16Array } values 꼭짓점마다 componentCount 개의 값.
 * @param { ArrayLike<number> } cornerIndices 삼각형마다 꼭짓점 번호 셋.
 * @param { number } componentCount 꼭짓점 하나의 값 수.
 * @returns { Float32Array | Uint16Array } 번호마다 푼 값. (cornerIndices.length x componentCount 개)
 */
function unweldAttributeArray(values, cornerIndices, componentCount) {
	const resultArray = new values.constructor(cornerIndices.length * componentCount);
	for (let cornerIndex = 0; cornerIndex < cornerIndices.length; ++cornerIndex) {
		for (let componentIndex = 0; componentIndex < componentCount; ++componentIndex) {
			const valueIndex = cornerIndices[cornerIndex] * componentCount + componentIndex;
			resultArray[cornerIndex * componentCount + componentIndex] = valueIndex < values.length ? values[valueIndex] : 0;
		}
	}
	return resultArray;
}

//==============================================================================
// 노멀이 없는 glTF 프리미티브를 평평한 노멀로 풀기. (glTF 2.0 명세: 노멀이 없으면 삼각형마다 노멀 하나인 평평한 노멀이고, 탄젠트는 무시한다)
// - 꼭짓점을 번호 차례대로 삼각형마다 따로 풀고 번호 없이 그린다. (위치, 텍스처 좌표, 2 번 텍스처 좌표, 색, 조인트, 가중치, 모프 타깃의 델타)
// - 삼각형마다 (p1 - p0) x (p2 - p0) 을 길이 1 로 줄여 세 꼭짓점에 준다. (넓이가 0 인 삼각형은 0, 셈은 64 비트 실수로 하고 Float32Array 에 담는다)
// - 툰 GLB 읽기(glbmeshreader.js 의 createFlatNormals)와 같은 차례, 같은 셈이다.
//==============================================================================
/**
 * @param { { positions: Float32Array, textureCoordinates: Float32Array | null, secondTextureCoordinates: Float32Array | null, vertexColors: Float32Array | null, joints: Uint16Array, weights: Float32Array, indices: Uint16Array | Uint32Array | null, morphTargets: object[] } } primitiveArrays 프리미티브의 꼭짓점 배열. (indices 가 null 이면 꼭짓점 셋씩 삼각형)
 * @returns { object } 같은 칸에 normals 를 더한 것. (indices 는 null, morphTargets 는 델타를 푼 새 목록)
 */
function createFlatNormalArrays(primitiveArrays) {
	const vertexCount = primitiveArrays.positions.length / 3;
	const cornerIndices = primitiveArrays.indices !== null ? primitiveArrays.indices : System.Array.from({ length: vertexCount }, (value, index) => {
		return index;
	});
	const positions = unweldAttributeArray(primitiveArrays.positions, cornerIndices, 3);
	const normals = new System.Float32Array(positions.length);
	const triangleCount = System.Math.floor(positions.length / 9);
	for (let triangleIndex = 0; triangleIndex < triangleCount; ++triangleIndex) {
		const offset = triangleIndex * 9;
		const firstEdgeX = positions[offset + 3] - positions[offset];
		const firstEdgeY = positions[offset + 4] - positions[offset + 1];
		const firstEdgeZ = positions[offset + 5] - positions[offset + 2];
		const secondEdgeX = positions[offset + 6] - positions[offset];
		const secondEdgeY = positions[offset + 7] - positions[offset + 1];
		const secondEdgeZ = positions[offset + 8] - positions[offset + 2];
		const crossX = firstEdgeY * secondEdgeZ - firstEdgeZ * secondEdgeY;
		const crossY = firstEdgeZ * secondEdgeX - firstEdgeX * secondEdgeZ;
		const crossZ = firstEdgeX * secondEdgeY - firstEdgeY * secondEdgeX;
		const length = System.Math.sqrt(crossX * crossX + crossY * crossY + crossZ * crossZ);
		if (length <= 0) {
			continue;
		}
		for (let cornerIndex = 0; cornerIndex < 3; ++cornerIndex) {
			normals[offset + cornerIndex * 3] = crossX / length;
			normals[offset + cornerIndex * 3 + 1] = crossY / length;
			normals[offset + cornerIndex * 3 + 2] = crossZ / length;
		}
	}
	return {
		positions: positions,
		normals: normals,
		textureCoordinates: primitiveArrays.textureCoordinates !== null ? unweldAttributeArray(primitiveArrays.textureCoordinates, cornerIndices, 2) : null,
		secondTextureCoordinates: primitiveArrays.secondTextureCoordinates !== null ? unweldAttributeArray(primitiveArrays.secondTextureCoordinates, cornerIndices, 2) : null,
		vertexColors: primitiveArrays.vertexColors !== null ? unweldAttributeArray(primitiveArrays.vertexColors, cornerIndices, 4) : null,
		joints: unweldAttributeArray(primitiveArrays.joints, cornerIndices, 4),
		weights: unweldAttributeArray(primitiveArrays.weights, cornerIndices, 4),
		indices: null,
		morphTargets: primitiveArrays.morphTargets.map((morphTarget) => {
			return {
				name: morphTarget.name,
				positionDeltas: unweldAttributeArray(morphTarget.positionDeltas, cornerIndices, 3),
				normalDeltas: morphTarget.normalDeltas !== null ? unweldAttributeArray(morphTarget.normalDeltas, cornerIndices, 3) : null,
			};
		}),
	};
}

//==============================================================================
// glTF 필수 확장 확인. (extensionsRequired 에 읽지 못하는 확장이 있으면 오류를 던진다)
//==============================================================================
/**
 * @param { object } json glTF JSON.
 */
function checkRequiredExtensions(json) {
	for (const extensionName of json.extensionsRequired || []) {
		if (SUPPORTED_EXTENSION_LIST.includes(extensionName)) {
			continue;
		}
		const message = UNSUPPORTED_EXTENSION_MESSAGE_TABLE[extensionName];
		throw new Error(message !== undefined ? message : `SkinnedModel: required extension ${extensionName} is not supported.`);
	}
}

//==============================================================================
// 스킨드 모델. (모델 인스턴스, 메시/본/스킨/머티리얼/애니메이션 데이터 + 포즈 상태)
// - GLB(바이너리 glTF)와 바이너리 FBX 를 공통 중립 스키마로 해석해 GL 리소스를 구성한다.
// - 스킨 없는 정적 메시는 합성 스킨(조인트 1개)으로, 모프 타깃은 실수 텍스처로 올려 같은 스키닝 경로로 그린다.
// - 애니메이션 크로스페이드와 조인트 회전 오프셋(절차 포즈 가공), 모프 가중치(glTF weights / 프로그램)를 지원한다.
// - 렌더링은 렌더러가 담당한다. (모델은 렌더 기능을 갖지 않는다) 그리는 길은 둘이다.
//   공통 길: ToonRenderer.drawSkinnedModel 과 DrawQueue3D.addSkinnedModel. 모형 파일의 재질(LitMaterial)이나 드로어블마다 준 재질(LitMaterial, UnlitMaterial, ToonMaterial)로, 다른 모형과 같은 빛, 그림자, 선, 후처리를 받는다. 새로 짓는 화면은 이 길을 쓴다.
//   렌더러 길: SkinnedModelRenderer 는 예전 화면(LegacyLitMaterial)을 공통 길 위에서 부르는 쪽의 상태로 그리고, HumanSkinRenderer 는 사람 피부의 전용 셰이더로 그린다.
// - 읽기(loadFromUrl, loadFromBytes, loadFromFbxUrl, loadFromFbxBytes)에는 렌더러가 없어도 된다. 렌더러 없이 읽은 모델도 두 길 모두로 그리고, 화면은 렌더러를 주고 읽은 것과 같다.
//   렌더러를 주면 그 셰이더 프로그램이 머티리얼의 참조 셰이더가 된다. (LitMaterial.apply 를 인자 없이 부르거나 getShaderProgram 을 읽는 코드가 쓴다)
// - 경계 구(getBoundingSphere)는 update 나 applyPose 로 셈한 지금 자세의 것이다. 공통 길이 화면 밖을 거르고 점광과 프로브를 고르는 데 쓴다.
//==============================================================================
/**
 * @example <caption>GLB 모델을 불러와 걷는 애니메이션 돌리기</caption>
 * import { SkinnedModel, SkinnedModelRenderer, Camera3D, Matrix4, Vector3 } from "./build/vanilla.js";
 *
 * const width = 640;
 * const height = 360;
 * const canvas = document.createElement("canvas");
 * canvas.width = width;
 * canvas.height = height;
 * document.body.appendChild(canvas);
 * const webGL2RenderingContext = canvas.getContext("webgl2");
 * const skinnedModelRenderer = new SkinnedModelRenderer(webGL2RenderingContext);
 * const skinnedModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb", skinnedModelRenderer);
 * const animationNameList = skinnedModel.getAnimationNameList();
 * console.log(animationNameList.join(", "));
 * skinnedModel.playAnimation("Walk", 0);
 *
 * const cameraX = 0;
 * const cameraY = 80;
 * const cameraZ = 220;
 * const camera = new Camera3D();
 * camera.setPerspective(Math.PI / 3, 1, 2000);
 * camera.setAspectRatio(width / height);
 * const eyePosition = Vector3.create(cameraX, cameraY, cameraZ);
 * const targetPosition = Vector3.create(0, 45, 0);
 * camera.lookAt(eyePosition, targetPosition);
 * const viewProjectionMatrix = camera.getViewProjectionMatrix();
 * const viewProjectionElements = viewProjectionMatrix.getElements();
 * const modelMatrix = Matrix4.createIdentity();
 * const modelMatrixElements = modelMatrix.getElements();
 * webGL2RenderingContext.enable(webGL2RenderingContext.DEPTH_TEST);
 *
 * let previousTime = performance.now();
 * function drawFrame(currentTime) {
 * 	const deltaTime = Math.max(0, currentTime - previousTime) / 1000;
 * 	previousTime = currentTime;
 * 	skinnedModel.update(deltaTime);
 * 	webGL2RenderingContext.viewport(0, 0, width, height);
 * 	webGL2RenderingContext.clearColor(0.16, 0.2, 0.26, 1);
 * 	webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
 * 	skinnedModelRenderer.draw(skinnedModel, viewProjectionElements, modelMatrixElements, cameraX, cameraY, cameraZ);
 * 	requestAnimationFrame(drawFrame);
 * }
 * requestAnimationFrame(drawFrame);
 */
export class SkinnedModel extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { ShaderProgram } */ #shaderProgram;
	/** @private @type { object[] } */ #nodeList;
	/** @private @type { number[] } */ #rootNodeIndices;
	/** @private @type { object[] } */ #skinList;
	/** @private @type { object[] } */ #drawableList;
	/** @private @type { object[] } */ #animationList;
	/** @private @type { object | null } */ #currentAnimation;
	/** @private @type { object | null } */ #previousAnimation;
	/** @private @type { number } */ #currentTime;
	/** @private @type { number } */ #previousTime;
	/** @private @type { number } */ #fadeDuration;
	/** @private @type { number } */ #fadeElapsed;
	/** @private @type { number } */ #timeScale;
	/** @private @type { boolean } */ #isLooped; // 지금 클립의 되풀이.
	/** @private @type { boolean } */ #isPreviousLooped; // 넘어가며 섞는 앞 클립의 되풀이.
	/** @private @type { Map<number, Quaternion> } */ #jointRotationOffsets;
	/** @private @type { SkinnedModelAsset | null } */ #asset; // 나눠 쓰는 자산. (올리기 전이나 destroy 뒤에는 null)
	/** @private @type { Material[] } */ #instanceMaterialList; // getMaterial 로 갈라진 이 인스턴스의 머티리얼. (destroy 가 지운다)
	/** @private @type { boolean } */ #isDefaultMaterialDoubleSided = true; // 재질을 주지 않은 메시의 기본 재질이 양면인지. (glTF 를 읽으면 명세의 처음 값대로 거짓)
	/** @private @type { string | null } */ #colorSpace = null; // 파일의 꼭짓점 색을 담을 색 공간. (loadFromBytes 가 받은 값, null 이면 엔진의 색 공간)
	/** @private @type { object } */ #modelBounds; // 지금 자세의 모형 전체 경계 구. ({ boundingCenter, boundingRadius }, 드로어블의 공통 길 모형이 모두 같은 객체를 쥔다)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext WebGL2 렌더링 컨텍스트. (null 이면 GL 업로드를 하지 않는 모델)
	 * @param { ShaderProgram | null } shaderProgram 머티리얼이 참조할 셰이더 프로그램. (렌더러의 getShaderProgram, null 이면 렌더러 없이 올린다)
	 */
	constructor(webGL2RenderingContext, shaderProgram) {
		super();

		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#shaderProgram = shaderProgram;
		this.#nodeList = [];
		this.#rootNodeIndices = [];
		this.#skinList = [];
		this.#drawableList = [];
		this.#animationList = [];
		this.#currentAnimation = null;
		this.#previousAnimation = null;
		this.#currentTime = 0;
		this.#previousTime = 0;
		this.#fadeDuration = 0;
		this.#fadeElapsed = 0;
		this.#timeScale = 1;
		this.#isLooped = true;
		this.#isPreviousLooped = true;
		this.#jointRotationOffsets = new System.Map();
		this.#asset = null;
		this.#instanceMaterialList = [];
		this.#modelBounds = { boundingCenter: [0, 0, 0], boundingRadius: 0 };
	}

	//==============================================================================
	// 셰이더 없이 생성. (정적)
	// - 렌더링 컨텍스트를 주지 않으면 해석과 포즈 계산만 하는 모델이다. 애니메이션 원본 모델이나 단위 시험처럼 GL 없이 interpretContent / interpretFbxContent 와 update 만 쓴다. (uploadMeshesAndMaterials 는 던진다)
	// - 렌더링 컨텍스트를 주면 parseBinary, parseFbxContent, uploadMeshesAndMaterials 로 렌더러 없이 올린다. 읽은 서술을 고쳐 올릴 때 쓴다.
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext | null } [webGL2RenderingContext] 올릴 렌더링 컨텍스트. (기본 null 이면 올리지 않는 모델)
	 * @returns { SkinnedModel } 셰이더가 없는 모델.
	 * @example <caption>GL 없이 GLB 를 해석하고 포즈만 셈하기</caption>
	 * import { SkinnedModel } from "./build/vanilla.js";
	 *
	 * const response = await fetch("examples/ancientmountain/assets/fox.glb");
	 * const arrayBuffer = await response.arrayBuffer();
	 * const glbChunks = SkinnedModel.readGlbChunks(arrayBuffer);
	 * const skinnedModel = SkinnedModel.createWithoutShaderProgram();
	 * const interpretation = skinnedModel.interpretContent(glbChunks.json, glbChunks.binaryBuffer);
	 * skinnedModel.playAnimation("Run", 0);
	 * skinnedModel.update(0.5);
	 * const nodeList = skinnedModel.getNodeList();
	 * console.log(interpretation.meshDescriptionList.length, nodeList.length);
	 */
	static createWithoutShaderProgram(webGL2RenderingContext = null) {
		return new SkinnedModel(webGL2RenderingContext, null);
	}

	//==============================================================================
	// URL 로부터 로드. (정적, GLB 바이너리 glTF)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext WebGL2 렌더링 컨텍스트.
	 * @param { string } url GLB 파일 주소.
	 * @param { SkinnedModelRenderer | null } [skinnedModelRenderer] 셰이더 프로그램을 빌려 올 렌더러. (기본 null 이면 렌더러 없이 읽는다, 어느 길로 그려도 화면은 같다)
	 * @returns { Promise<SkinnedModel> } GL 리소스까지 올린 모델. (응답이 실패하거나 GLB 가 아니면 오류를 던진다)
	 * - 자산 캐시를 쓴다. 같은 셰이더 프로그램으로 같은 주소(SkinnedModelAsset.normalizeKey)를 이미 받았으면 받지도 풀지도 않고
	 *   그 자산을 나눠 쓰는 새 인스턴스를 돌려준다. 함께 받는 중이면 끝나기를 기다려 나눠 쓴다.
	 *   렌더러 없이 읽은 자산과 렌더러를 주고 읽은 자산도 나눠 쓴다. (SkinnedModelAsset.find)
	 * @example <caption>렌더러 없이 읽어 툰 렌더러로 그리기</caption>
	 * import { Camera3D, Matrix4, SkinnedModel, ToonRenderer, Vector3 } from "./build/vanilla.js";
	 *
	 * const canvas = Object.assign(document.createElement("canvas"), { width: 640, height: 360 });
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const skinnedModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb");
	 * skinnedModel.playAnimation("Walk", 0);
	 * skinnedModel.update(0.4);
	 * const camera = new Camera3D();
	 * camera.setPerspective(Math.PI / 3, 1, 2000);
	 * camera.setAspectRatio(canvas.width / canvas.height);
	 * camera.lookAt(Vector3.create(0, 80, 220), Vector3.create(0, 45, 0));
	 * renderer.beginFrameWithMatrices(camera.getViewMatrix(), camera.getProjectionMatrix());
	 * renderer.drawSkinnedModel(skinnedModel, Matrix4.createIdentity());
	 * renderer.endFrame();
	 */
	static async loadFromUrl(webGL2RenderingContext, url, skinnedModelRenderer = null) {
		const model = await SkinnedModel.#loadCachedAsset(webGL2RenderingContext, url, readRendererShaderProgram(skinnedModelRenderer), async () => {
			const response = await System.fetch(url);
			if (!isResponseSuccess(response, url)) {
				throw new Error(`SkinnedModel load failed: ${url}`);
			}
			const arrayBuffer = await response.arrayBuffer();
			const loadedModel = await SkinnedModel.loadFromBytes(webGL2RenderingContext, arrayBuffer, skinnedModelRenderer);
			return loadedModel;
		});
		return model;
	}

	//==============================================================================
	// 자산 캐시를 거쳐 짓기. (캐시에 있으면 인스턴스, 받는 중이면 기다려 인스턴스, 없으면 지어 캐시에 넣는다, 렌더러 없이 받으면 shaderProgram 이 null)
	//==============================================================================
	static async #loadCachedAsset(webGL2RenderingContext, url, shaderProgram, createModel) {
		const assetKey = SkinnedModelAsset.normalizeKey(url);
		const cachedAsset = SkinnedModelAsset.find(assetKey, shaderProgram, webGL2RenderingContext);
		if (cachedAsset) {
			return SkinnedModel.createFromAsset(cachedAsset);
		}
		const pendingPromise = findPendingAssetLoad(webGL2RenderingContext, assetKey, shaderProgram);
		if (pendingPromise !== null) {
			await pendingPromise;
			const loadedAsset = SkinnedModelAsset.find(assetKey, shaderProgram, webGL2RenderingContext);
			if (loadedAsset) {
				return SkinnedModel.createFromAsset(loadedAsset);
			}
			// 기다리는 사이 첫 모델이 지워졌거나 다른 렌더러가 자산을 가져갔다. (다시 받는다)
			return SkinnedModel.#loadCachedAsset(webGL2RenderingContext, url, shaderProgram, createModel);
		}
		const loadPromise = createModel().then((model) => {
			SkinnedModelAsset.register(assetKey, model.getAsset());
			return model;
		});
		const pendingLoad = { webGL2RenderingContext: webGL2RenderingContext, assetKey: assetKey, shaderProgram: shaderProgram, promise: loadPromise };
		pendingAssetLoadSet.add(pendingLoad);
		try {
			const model = await loadPromise;
			return model;
		}
		finally {
			pendingAssetLoadSet.delete(pendingLoad);
		}
	}

	//==============================================================================
	// 자산으로부터 인스턴스 짓기. (정적, 자산의 버퍼, 머티리얼 원형, 클립을 나눠 쓰고 포즈와 재생 상태는 따로, GPU 업로드 없음)
	//==============================================================================
	/**
	 * @param { SkinnedModelAsset } skinnedModelAsset 나눠 쓸 자산. (지워진 자산이면 오류를 던진다)
	 * @returns { SkinnedModel } 자산의 참조 수를 하나 늘린 새 인스턴스. (노드는 자산을 올릴 때의 원형에서 베낀다)
	 */
	static createFromAsset(skinnedModelAsset) {
		skinnedModelAsset.retain();
		const model = new SkinnedModel(skinnedModelAsset.getWebGL2RenderingContext(), skinnedModelAsset.getShaderProgram());
		model.#attachAsset(skinnedModelAsset);
		return model;
	}

	//==============================================================================
	// 자산 붙이기. (자산의 원형에서 노드, 스킨, 드로어블을 베끼고 클립 목록은 나눠 쓴다, 참조 수는 부른 쪽이 늘린다)
	//==============================================================================
	#attachAsset(skinnedModelAsset) {
		this.#asset = skinnedModelAsset;
		this.#nodeList = skinnedModelAsset.getNodeList().map(createInstanceNode);
		this.#rootNodeIndices = skinnedModelAsset.getRootNodeIndices().slice();
		this.#skinList = skinnedModelAsset.getSkinList().map(createInstanceSkin);
		this.#modelBounds = { boundingCenter: [0, 0, 0], boundingRadius: 0 };
		this.#drawableList = skinnedModelAsset.getDrawableList().map((templateDrawable) => createInstanceDrawable(templateDrawable, skinnedModelAsset.getConstantAttributeBuffer(), this.#modelBounds));
		this.#animationList = skinnedModelAsset.getAnimationList();
		// 해석할 때처럼 첫 클립을 돌린다.
		this.#currentAnimation = this.#animationList.length > 0 ? this.#animationList[0] : null;
		this.#previousAnimation = null;
	}

	//==============================================================================
	// 인스턴스 짓기. (이 모델과 같은 자산을 나눠 쓰는 새 모델, 유니티의 Instantiate 처럼 GPU 자원을 다시 올리지 않는다)
	//==============================================================================
	/**
	 * @returns { SkinnedModel } 새 인스턴스. (노드는 자산을 올릴 때의 원형에서 베끼고 재생 상태는 처음부터, 올리기 전이면 오류를 던진다)
	 * @example <caption>여우 하나를 받아 열 마리 띄우기</caption>
	 * import { SkinnedModel } from "./build/vanilla.js";
	 *
	 * const canvas = document.createElement("canvas");
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const sourceModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb");
	 * const modelList = [sourceModel];
	 * for (let modelIndex = 1; modelIndex < 10; ++modelIndex) {
	 * 	const instanceModel = sourceModel.createInstance();
	 * 	instanceModel.playAnimation(modelIndex % 2 === 0 ? "Walk" : "Run", 0);
	 * 	modelList.push(instanceModel);
	 * }
	 * const skinnedModelAsset = sourceModel.getAsset();
	 * console.log(skinnedModelAsset.getReferenceCount(), skinnedModelAsset.getGpuByteCount());
	 * for (const model of modelList) {
	 * 	model.destroy();
	 * }
	 * console.log(skinnedModelAsset.isDestroyed());
	 */
	createInstance() {
		const skinnedModelAsset = this.#asset;
		if (!skinnedModelAsset) {
			throw new Error("SkinnedModel: no asset to instance (upload first).");
		}
		return SkinnedModel.createFromAsset(skinnedModelAsset);
	}

	//==============================================================================
	// 자산 반환.
	//==============================================================================
	/**
	 * @returns { SkinnedModelAsset | null } 나눠 쓰는 자산. (올리기 전이나 destroy 뒤에는 null)
	 */
	getAsset() {
		return this.#asset;
	}

	//==============================================================================
	// 바이트로부터 로드. (정적, GLB 바이너리 glTF, loadFromUrl 의 fetch 뒤 부분)
	// - 번들에 담긴 바이트나 BlobAsset 처럼 이미 받은 데이터에서 짓는다.
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext WebGL2 렌더링 컨텍스트.
	 * @param { ArrayBuffer } arrayBuffer GLB 파일 바이트.
	 * @param { SkinnedModelRenderer | null } [skinnedModelRenderer] 셰이더 프로그램을 빌려 올 렌더러. (기본 null 이면 렌더러 없이 읽는다)
	 * @param { string } [colorSpace] 파일의 꼭짓점 색을 담을 색 공간. (ColorSpace, 그릴 ToonRenderer 의 getColorSpace 와 같은 값, 기본은 엔진의 색 공간)
	 * @param { object | null } [readOptions] 읽기 꼴. ({ isMtoonFollowed }, 기본 null, readGlbArrays 의 읽기 꼴과 같은 이름)
	 *   isMtoonFollowed (기본 false) 가 true 면 VRM 의 툰 재질(MToon, 1.0 과 0.x)을 따라 읽는다. 바깥선이 있는 재질의 프리미티브마다 readGlbArrays 와 같은 껍데기를 지어 뼈대와 모프를 따르게 하고, UV 의 옮김을 재질의 것(0.x 의 _MainTex 포함)으로 굽고, 그 재질의 꼭짓점 색은 명세대로 읽지 않는다.
	 * @returns { Promise<SkinnedModel> } GL 리소스까지 올린 모델. (GLB 가 아니면 오류를 던진다)
	 * @example <caption>이미 받은 바이트로 모델 짓기</caption>
	 * import { SkinnedModel } from "./build/vanilla.js";
	 *
	 * const canvas = document.createElement("canvas");
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const response = await fetch("examples/ancientmountain/assets/fox.glb");
	 * const arrayBuffer = await response.arrayBuffer();
	 * const skinnedModel = await SkinnedModel.loadFromBytes(webGL2RenderingContext, arrayBuffer);
	 * const drawableList = skinnedModel.getDrawableList();
	 * console.log(drawableList.length);
	 * skinnedModel.destroy();
	 * @example <caption>VRM 의 툰 재질을 따라 바깥선 껍데기까지 짓기</caption>
	 * import { SkinnedModel, ToonRenderer } from "./build/vanilla.js";
	 *
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const arrayBuffer = await (await fetch("examples/toonshading/assets/VRM1_Constraint_Twist_Sample.vrm")).arrayBuffer();
	 * const skinnedModel = await SkinnedModel.loadFromBytes(webGL2RenderingContext, arrayBuffer, null, renderer.getColorSpace(), { isMtoonFollowed: true });
	 * const outlinedList = skinnedModel.getDrawableList().filter((drawable) => drawable.mesh.outlineIndexCount > 0);
	 * console.log(outlinedList.length > 0);
	 * skinnedModel.destroy();
	 */
	static async loadFromBytes(webGL2RenderingContext, arrayBuffer, skinnedModelRenderer = null, colorSpace = readEngineColorSpace(), readOptions = null) {
		const model = new SkinnedModel(webGL2RenderingContext, readRendererShaderProgram(skinnedModelRenderer));
		model.#colorSpace = colorSpace;
		await model.parseBinary(arrayBuffer, readOptions);
		return model;
	}

	//==============================================================================
	// URL 로부터 로드. (정적, 바이너리 FBX)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext WebGL2 렌더링 컨텍스트.
	 * @param { string } url 바이너리 FBX 파일 주소.
	 * @param { SkinnedModelRenderer | null } [skinnedModelRenderer] 셰이더 프로그램을 빌려 올 렌더러. (기본 null 이면 렌더러 없이 읽는다)
	 * @returns { Promise<SkinnedModel> } GL 리소스까지 올린 모델. (loadFromUrl 처럼 자산 캐시를 쓴다)
	 */
	static async loadFromFbxUrl(webGL2RenderingContext, url, skinnedModelRenderer = null) {
		const shaderProgram = readRendererShaderProgram(skinnedModelRenderer);
		const model = await SkinnedModel.#loadCachedAsset(webGL2RenderingContext, url, shaderProgram, async () => {
			const sceneData = await FbxLoader.loadFromUrl(url);
			const loadedModel = new SkinnedModel(webGL2RenderingContext, shaderProgram);
			await loadedModel.parseFbxContent(sceneData);
			return loadedModel;
		});
		return model;
	}

	//==============================================================================
	// 바이트로부터 로드. (정적, 바이너리 FBX, loadFromFbxUrl 의 fetch 뒤 부분)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext WebGL2 렌더링 컨텍스트.
	 * @param { ArrayBuffer } arrayBuffer 바이너리 FBX 파일 바이트.
	 * @param { SkinnedModelRenderer | null } [skinnedModelRenderer] 셰이더 프로그램을 빌려 올 렌더러. (기본 null 이면 렌더러 없이 읽는다)
	 * @returns { Promise<SkinnedModel> } GL 리소스까지 올린 모델.
	 */
	static async loadFromFbxBytes(webGL2RenderingContext, arrayBuffer, skinnedModelRenderer = null) {
		const sceneData = await new FbxLoader().parse(arrayBuffer);
		const model = new SkinnedModel(webGL2RenderingContext, readRendererShaderProgram(skinnedModelRenderer));
		await model.parseFbxContent(sceneData);
		return model;
	}

	//==============================================================================
	// GLB 청크 읽기. (정적, 머리 확인 + JSON 청크 + BIN 청크, GL 무관)
	//==============================================================================
	/**
	 * @param { ArrayBuffer } arrayBuffer GLB 파일 바이트.
	 * @returns { { json: object, binaryBuffer: ArrayBuffer } } JSON 청크를 읽은 객체와 BIN 청크 바이트. (머리가 GLB 가 아니거나 청크가 깨졌거나 JSON, BIN 가운데 하나라도 없으면 오류를 던진다)
	 */
	static readGlbChunks(arrayBuffer) {
		const dataView = new System.DataView(arrayBuffer);
		if (arrayBuffer.byteLength < 12 || dataView.getUint32(0, true) !== 0x46546c67) {
			throw new Error("SkinnedModel: not a GLB file.");
		}

		// 청크 순회. (JSON + BIN)
		let json = null;
		let binaryBuffer = null;
		let chunkOffset = 12;
		while (chunkOffset < arrayBuffer.byteLength) {
			if (chunkOffset + 8 > arrayBuffer.byteLength) {
				throw new Error("SkinnedModel: invalid GLB chunks.");
			}
			const chunkLength = dataView.getUint32(chunkOffset, true);
			const chunkType = dataView.getUint32(chunkOffset + 4, true);
			const chunkStart = chunkOffset + 8;
			if (chunkStart + chunkLength > arrayBuffer.byteLength) {
				throw new Error("SkinnedModel: invalid GLB chunks.");
			}
			if (chunkType === GLB_CHUNKTYPE_JSON) {
				const jsonBytes = new System.Uint8Array(arrayBuffer, chunkStart, chunkLength);
				const jsonText = new System.TextDecoder().decode(jsonBytes);
				json = System.JSON.parse(jsonText);
			}
			else if (chunkType === GLB_CHUNKTYPE_BINARY) {
				binaryBuffer = arrayBuffer.slice(chunkStart, chunkStart + chunkLength);
			}
			chunkOffset = chunkStart + chunkLength;
		}
		if (!json || !binaryBuffer) {
			throw new Error("SkinnedModel: invalid GLB chunks.");
		}
		return { json: json, binaryBuffer: binaryBuffer };
	}

	//==============================================================================
	// GLB 바이너리 해석.
	//==============================================================================
	/**
	 * @param { ArrayBuffer } arrayBuffer GLB 파일 바이트.
	 * @param { object | null } [readOptions] 읽기 꼴. (loadFromBytes 와 같다)
	 */
	async parseBinary(arrayBuffer, readOptions = null) {
		const glbChunks = SkinnedModel.readGlbChunks(arrayBuffer);
		await this.parseContent(glbChunks.json, glbChunks.binaryBuffer, readOptions);
	}

	//==============================================================================
	// glTF 내용 해석. (노드 / 스킨 / 메시 / 애니메이션 / 텍스처 → GL 업로드)
	//==============================================================================
	/**
	 * @param { object } json glTF JSON.
	 * @param { ArrayBuffer } binaryBuffer GLB 의 BIN 청크.
	 * @param { object | null } [readOptions] 읽기 꼴. (loadFromBytes 와 같다)
	 */
	async parseContent(json, binaryBuffer, readOptions = null) {
		const interpretation = this.interpretContent(json, binaryBuffer, readOptions);
		await this.uploadMeshesAndMaterials(interpretation.meshDescriptionList, interpretation.materialDescriptionList);
	}

	//==============================================================================
	// glTF 내용 해석. (GL 무관, 노드 / 스킨 / 애니메이션을 채우고 중립 메시 / 머티리얼 서술을 돌려준다)
	// - 바깥(uri) 이미지는 텍스처 없음, inverseBindMatrices 가 없는 스킨은 단위 행렬, 노드가 없거나 모르는 경로의 채널은 버린다.
	// - 노멀이 없는 프리미티브는 glTF 2.0 명세대로 평평한 노멀(삼각형마다 하나)이다. 꼭짓점을 삼각형마다 따로 풀어 면 노멀을 주고 indices 는 null 이다.
	//==============================================================================
	/**
	 * @param { object } json glTF JSON.
	 * @param { ArrayBuffer } binaryBuffer GLB 의 BIN 청크.
	 * @param { object | null } [readOptions] 읽기 꼴. (loadFromBytes 와 같다, isMtoonFollowed 를 켜면 바깥선이 있는 메시 서술에 outlineShell { width, matrix } 가 붙고 uploadMeshesAndMaterials 가 껍데기를 짓는다)
	 * @returns { { meshDescriptionList: object[], materialDescriptionList: object[] } } 중립 메시 서술 목록과 중립 머티리얼 서술 목록. (uploadMeshesAndMaterials 에 넘긴다)
	 */
	interpretContent(json, binaryBuffer, readOptions = null) {
		checkRequiredExtensions(json);
		const isMtoonFollowed = readOptions !== null && readOptions.isMtoonFollowed === true;
		if (isMtoonFollowed) {
			// VRM 0.x 의 재질을 1.0 꼴로. (받은 JSON 은 고치지 않는다)
			json = System.Object.assign({}, json, { materials: readMtoonMaterials(json) });
		}
		const skinBindScaleTable = new System.Map(); // 스킨 번호 → 메시 좌표 1 의 모형 좌표 크기. (바깥선 굵기를 메시 좌표로 바꾼다)

		// 노드 구성.
		checkGltfModel(json);
		this.#nodeList = json.nodes.map((node) => {
			const rotation = node.rotation ? Quaternion.create(node.rotation[0], node.rotation[1], node.rotation[2], node.rotation[3]) : Quaternion.identity();
			return {
				name: node.name || "",
				childIndices: node.children || [],
				meshIndex: node.mesh,
				skinIndex: node.skin,
				baseTranslation: node.translation ? node.translation.slice() : [0, 0, 0],
				baseRotation: rotation,
				baseScale: node.scale ? node.scale.slice() : [1, 1, 1],
				currentTranslation: [0, 0, 0],
				currentRotation: Quaternion.identity(),
				currentScale: [1, 1, 1],
				worldMatrix: Matrix4.createIdentity(),
			};
		});
		const scene = json.scenes[json.scene || 0];
		this.#rootNodeIndices = scene.nodes.slice();

		// 스킨 구성.
		this.#skinList = (json.skins || []).map((skin) => {
			const inverseBindArray = skin.inverseBindMatrices !== undefined ? readFloatAccessorArray(json, binaryBuffer, skin.inverseBindMatrices) : null;
			const inverseBindMatrices = [];
			for (let jointIndex = 0; jointIndex < skin.joints.length; ++jointIndex) {
				const matrix = Matrix4.createIdentity();
				if (inverseBindArray !== null && inverseBindArray.length >= jointIndex * 16 + 16) {
					const elements = matrix.getElements();
					elements.set(inverseBindArray.subarray(jointIndex * 16, jointIndex * 16 + 16));
				}
				inverseBindMatrices.push(matrix);
			}
			return {
				jointNodeIndices: skin.joints.slice(),
				inverseBindMatrices: inverseBindMatrices,
				jointMatrixArray: new System.Float32Array(skin.joints.length * 16),
			};
		});

		// 이미지 서술 구성 헬퍼. (텍스처 참조 → 임베디드 이미지 바이트)
		function createImageDescription(textureInfo) {
			if (!textureInfo) {
				return null;
			}
			const texture = json.textures[textureInfo.index];
			const image = texture ? json.images[texture.source] : undefined;
			if (!image || image.bufferView === undefined) {
				return null;
			}
			const bufferView = json.bufferViews[image.bufferView];
			const imageBytes = new System.Uint8Array(binaryBuffer, bufferView.byteOffset || 0, bufferView.byteLength);
			return { bytes: imageBytes, mimeType: image.mimeType, flipY: false };
		}

		this.#isDefaultMaterialDoubleSided = false; // 재질을 주지 않은 프리미티브의 기본 재질도 명세의 처음 값이다. (한 면)
		// 중립 머티리얼 서술 구성. (glTF metallic-roughness → 그대로 매핑)
		const materialDescriptionList = (json.materials || []).map((material) => {
			const description = LitMaterial.createDefaultDescription();
			const pbrMetallicRoughness = material.pbrMetallicRoughness;
			if (pbrMetallicRoughness) {
				if (pbrMetallicRoughness.baseColorFactor) {
					description.baseColorFactor = pbrMetallicRoughness.baseColorFactor.slice(0, 3);
				}
				description.metallicFactor = pbrMetallicRoughness.metallicFactor !== undefined ? pbrMetallicRoughness.metallicFactor : 1;
				description.roughnessFactor = pbrMetallicRoughness.roughnessFactor !== undefined ? pbrMetallicRoughness.roughnessFactor : 1;
				description.baseColorImage = createImageDescription(pbrMetallicRoughness.baseColorTexture);
				description.metallicRoughnessImage = createImageDescription(pbrMetallicRoughness.metallicRoughnessTexture);
			}
			description.normalImage = createImageDescription(material.normalTexture);
			description.occlusionImage = createImageDescription(material.occlusionTexture);
			description.emissiveImage = createImageDescription(material.emissiveTexture);
			if (material.emissiveFactor) {
				description.emissiveFactor = material.emissiveFactor.slice(0, 3);
			}
			// 면과 알파. (처음 값은 명세대로 한 면, OPAQUE, 문턱 0.5, 공통 길만 따른다)
			return System.Object.assign(description, readGltfSurfaceDescription(material));
		});

		// 중립 메시 서술 구성. (메시 노드의 프리미티브, 접근자를 CPU 배열로 펼침)
		// - 스킨 없는 정적 메시는 노드 자신을 유일한 조인트로 갖는 합성 스킨을 붙여 같은 스키닝 경로로 그린다.
		const meshDescriptionList = [];
		for (let nodeIndex = 0; nodeIndex < this.#nodeList.length; ++nodeIndex) {
			const node = this.#nodeList[nodeIndex];
			if (node.meshIndex === undefined) {
				continue;
			}
			const mesh = json.meshes[node.meshIndex];
			const isStaticMesh = node.skinIndex === undefined;
			if (isStaticMesh) {
				this.#skinList.push({
					jointNodeIndices: [nodeIndex],
					inverseBindMatrices: [Matrix4.createIdentity()],
					jointMatrixArray: new System.Float32Array(16),
				});
				node.skinIndex = this.#skinList.length - 1;
			}
			const targetNameList = mesh.extras && mesh.extras.targetNames ? mesh.extras.targetNames : [];
			const nodeValue = json.nodes[nodeIndex];
			const baseMorphWeights = nodeValue.weights ? nodeValue.weights : (mesh.weights ? mesh.weights : []);
			for (const primitive of mesh.primitives) {
				const positions = readFloatAccessorArray(json, binaryBuffer, primitive.attributes.POSITION);
				const vertexCount = positions.length / 3;
				const normals = primitive.attributes.NORMAL !== undefined ? readFloatAccessorArray(json, binaryBuffer, primitive.attributes.NORMAL) : null;
				const textureCoordinates = primitive.attributes.TEXCOORD_0 !== undefined ? readFloatAccessorArray(json, binaryBuffer, primitive.attributes.TEXCOORD_0) : null;
				// 2 번 UV. (라이트맵 UV, TEXCOORD_0 이 있을 때만 읽는다, glTF 2.0 명세: TEXCOORD_n 번호는 0 부터 이어진다)
				const secondTextureCoordinates = textureCoordinates !== null && primitive.attributes.TEXCOORD_1 !== undefined ? readFloatAccessorArray(json, binaryBuffer, primitive.attributes.TEXCOORD_1) : null;
				const primitiveMaterial = primitive.material !== undefined && json.materials ? json.materials[primitive.material] : undefined;
				const mtoon = isMtoonFollowed && primitiveMaterial ? readMtoonDescription(json, primitiveMaterial) : null;
				const vertexColors = mtoon === null ? readVertexColorArray(json, binaryBuffer, primitive.attributes.COLOR_0) : null; // MToon 은 명세대로 꼭짓점 색을 읽지 않는다.
				if (textureCoordinates !== null && primitiveMaterial) {
					const pbrMetallicRoughness = primitiveMaterial.pbrMetallicRoughness || {};
					const surfaceTextureInfo = pbrMetallicRoughness.baseColorTexture || primitiveMaterial.normalTexture || primitiveMaterial.emissiveTexture;
					const transformedTextureInfo = mtoon !== null && mtoon.uvTextureInfo !== null ? mtoon.uvTextureInfo : surfaceTextureInfo;
					applyTextureTransform(textureCoordinates, transformedTextureInfo, 0);
					if (secondTextureCoordinates !== null) {
						applyTextureTransform(secondTextureCoordinates, transformedTextureInfo, 1);
					}
				}
				let joints = null;
				let weights = null;
				if (isStaticMesh) {
					joints = new System.Uint16Array(vertexCount * 4);
					weights = new System.Float32Array(vertexCount * 4);
					for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
						weights[vertexIndex * 4] = 1;
					}
				}
				else {
					joints = new System.Uint16Array(readAccessorArray(json, binaryBuffer, primitive.attributes.JOINTS_0));
					const weightAccessor = json.accessors[primitive.attributes.WEIGHTS_0];
					const weightSource = readAccessorArray(json, binaryBuffer, primitive.attributes.WEIGHTS_0);
					weights = new System.Float32Array(weightSource.length);
					if (weightAccessor.componentType === 5126) {
						weights.set(weightSource);
					}
					else {
						const normalizeDivisor = weightAccessor.componentType === 5121 ? 255 : 65535;
						for (let weightIndex = 0; weightIndex < weightSource.length; ++weightIndex) {
							weights[weightIndex] = weightSource[weightIndex] / normalizeDivisor;
						}
					}
				}
				let indices = null;
				if (primitive.indices !== undefined) {
					const indexSource = readAccessorArray(json, binaryBuffer, primitive.indices);
					checkIndexRange(indexSource, positions.length / 3);
					indices = indexSource instanceof System.Uint8Array ? new System.Uint16Array(indexSource) : indexSource;
				}

				// 모프 타깃. (위치 델타 필수, 노멀 델타 선택, 이름은 mesh.extras.targetNames)
				const morphTargets = [];
				const primitiveTargets = primitive.targets ? primitive.targets : [];
				for (let targetIndex = 0; targetIndex < primitiveTargets.length; ++targetIndex) {
					const target = primitiveTargets[targetIndex];
					if (target.POSITION === undefined) {
						continue;
					}
					const positionDeltas = readFloatAccessorArray(json, binaryBuffer, target.POSITION);
					const normalDeltas = target.NORMAL !== undefined ? readFloatAccessorArray(json, binaryBuffer, target.NORMAL) : null;
					const targetName = targetNameList[targetIndex] !== undefined ? targetNameList[targetIndex] : `target${targetIndex}`;
					morphTargets.push({ name: targetName, positionDeltas: positionDeltas, normalDeltas: normalDeltas });
				}
				const morphWeights = new System.Float32Array(morphTargets.length);
				for (let weightIndex = 0; weightIndex < morphTargets.length; ++weightIndex) {
					morphWeights[weightIndex] = baseMorphWeights[weightIndex] !== undefined ? baseMorphWeights[weightIndex] : 0;
				}

				// 노멀이 없으면 glTF 2.0 명세대로 평평한 노멀이다. (꼭짓점을 삼각형마다 풀어 번호 없이 그린다, 툰 GLB 읽기와 같다)
				let primitiveArrays = { positions: positions, normals: normals, textureCoordinates: textureCoordinates, secondTextureCoordinates: secondTextureCoordinates, vertexColors: vertexColors, joints: joints, weights: weights, indices: indices, morphTargets: morphTargets };
				if (normals === null) {
					primitiveArrays = createFlatNormalArrays(primitiveArrays);
				}

				// 바깥선 껍데기. (readGlbArrays 처럼 스킨 메시의 굵기는 쉬는 자세의 크기로 나눈 메시 좌표, 스킨 없는 메시는 쉬는 자세의 월드 길이)
				let outlineShell = null;
				if (mtoon !== null && isMtoonOutlined(mtoon) && (primitive.mode === undefined || primitive.mode === 4)) {
					let outlineWidth = mtoon.outlineWidthFactor;
					if (!isStaticMesh) {
						if (!skinBindScaleTable.has(node.skinIndex)) {
							skinBindScaleTable.set(node.skinIndex, readSkinBindScale(json, binaryBuffer, json.skins[node.skinIndex]));
						}
						outlineWidth /= skinBindScaleTable.get(node.skinIndex);
					}
					outlineShell = { width: outlineWidth, matrix: isStaticMesh ? readRestWorldMatrix(this.#nodeList, nodeIndex) : Matrix4.createIdentity() };
				}

				const materialName = primitiveMaterial && primitiveMaterial.name ? primitiveMaterial.name : "";
				meshDescriptionList.push({
					positions: primitiveArrays.positions,
					normals: primitiveArrays.normals,
					textureCoordinates: primitiveArrays.textureCoordinates,
					secondTextureCoordinates: primitiveArrays.secondTextureCoordinates,
					vertexColors: primitiveArrays.vertexColors,
					joints: primitiveArrays.joints,
					weights: primitiveArrays.weights,
					indices: primitiveArrays.indices,
					skinIndex: node.skinIndex,
					materialIndex: primitive.material !== undefined ? primitive.material : -1,
					materialName: materialName,
					nodeIndex: nodeIndex,
					morphTargets: primitiveArrays.morphTargets,
					morphWeights: morphWeights,
					outlineShell: outlineShell,
				});
			}
		}

		// 애니메이션 구성. (노드가 없거나 모르는 경로의 채널은 버린다)
		this.#animationList = (json.animations || []).map((animation) => {
			let duration = 0;
			const channels = [];
			for (const channel of animation.channels) {
				const sampler = animation.samplers[channel.sampler];
				const times = readFloatAccessorArray(json, binaryBuffer, sampler.input);
				const values = readFloatAccessorArray(json, binaryBuffer, sampler.output);
				if (times.length > 0) {
					duration = System.Math.max(duration, times[times.length - 1]);
				}
				const target = channel.target || {};
				if (target.node === undefined || !ANIMATION_PATH_SET.has(target.path)) {
					continue;
				}
				channels.push({
					nodeIndex: target.node,
					path: target.path,
					times: times,
					values: values,
					interpolation: ANIMATION_INTERPOLATION_SET.has(sampler.interpolation) ? sampler.interpolation : "LINEAR",
					cursor: 0,
				});
			}
			return { name: animation.name || "", duration: duration, channels: channels };
		});

		if (this.#animationList.length > 0) {
			this.#currentAnimation = this.#animationList[0];
		}
		return { meshDescriptionList: meshDescriptionList, materialDescriptionList: materialDescriptionList };
	}

	//==============================================================================
	// FBX 중간 표현 해석. (노드/스킨/메시/텍스처/애니메이션 → 기존 스키닝 파이프라인)
	//==============================================================================
	/**
	 * @param { object } sceneData FbxLoader 가 읽은 중간 표현.
	 */
	async parseFbxContent(sceneData) {
		const interpretation = this.interpretFbxContent(sceneData);
		await this.uploadMeshesAndMaterials(interpretation.meshDescriptionList, interpretation.materialDescriptionList);
	}

	//==============================================================================
	// FBX 중간 표현 해석. (GL 무관, 노드 / 스킨 / 애니메이션을 채우고 중립 메시 / 머티리얼 서술을 돌려준다)
	// - 본이 없는 클러스터는 단위 조인트, 배열 밖 정점 번호는 건너뛴다. 원본처럼 스킨이 붙은 메시만 담는다.
	// - 블렌드 셰이프는 GLB 의 것과 같은 모프 타깃이다. (이름은 채널의 이름, 처음 가중치는 DeformPercent)
	//==============================================================================
	/**
	 * @param { object } sceneData FbxLoader 가 읽은 중간 표현.
	 * @returns { { meshDescriptionList: object[], materialDescriptionList: object[] } } 중립 메시 서술 목록과 중립 머티리얼 서술 목록. (uploadMeshesAndMaterials 에 넘긴다)
	 */
	interpretFbxContent(sceneData) {
		// 노드 구성. (오일러 도 → 쿼터니언, 사전회전 우측 누적)
		checkNodeHierarchy(sceneData.nodeList.map((fbxNode) => fbxNode.childIndices));
		this.#nodeList = sceneData.nodeList.map((fbxNode) => {
			const rotationQuaternion = createQuaternionFromFbxEuler(fbxNode.rotationEulerDegrees[0], fbxNode.rotationEulerDegrees[1], fbxNode.rotationEulerDegrees[2]);
			const preRotationQuaternion = createQuaternionFromFbxEuler(fbxNode.preRotationDegrees[0], fbxNode.preRotationDegrees[1], fbxNode.preRotationDegrees[2]);
			const baseRotation = preRotationQuaternion.multiply(rotationQuaternion);
			return {
				name: fbxNode.name,
				childIndices: fbxNode.childIndices,
				meshIndex: undefined,
				skinIndex: undefined,
				baseTranslation: fbxNode.translation.slice(),
				baseRotation: baseRotation,
				baseScale: fbxNode.scale.slice(),
				currentTranslation: [0, 0, 0],
				currentRotation: Quaternion.identity(),
				currentScale: [1, 1, 1],
				worldMatrix: Matrix4.createIdentity(),
			};
		});
		this.#rootNodeIndices = sceneData.rootNodeIndices.slice();

		// 스킨 구성. (클러스터 → 조인트 노드 인덱스 + 링크 변환의 역행렬)
		const skinIdList = System.Array.from(sceneData.skinDeformerById.keys());
		this.#skinList = skinIdList.map((skinId) => {
			const skinDeformer = sceneData.skinDeformerById.get(skinId);
			const jointNodeIndices = [];
			const inverseBindMatrices = [];
			for (const clusterId of skinDeformer.clusterIds) {
				const cluster = sceneData.clusterById.get(clusterId);
				const boneNodeIndex = cluster && cluster.boneNodeId !== null ? sceneData.nodeIdToIndex.get(cluster.boneNodeId) : undefined;
				jointNodeIndices.push(boneNodeIndex !== undefined ? boneNodeIndex : -1);
				// 클러스터 Transform = TransformLink^-1 x 메시 바인드 전역행렬, 그 자체가 역바인드 행렬.
				// 미보유 시 TransformLink 의 역행렬로 대체. (메시 전역 = 단위행렬 가정, 둘 다 없으면 단위 행렬)
				let inverseBindMatrix = Matrix4.createIdentity();
				if (cluster && cluster.transform && cluster.transform.length >= 16) {
					const bindElements = inverseBindMatrix.getElements();
					bindElements.set(cluster.transform.slice(0, 16));
				}
				else if (cluster && cluster.transformLink && cluster.transformLink.length >= 16) {
					const linkMatrix = Matrix4.createIdentity();
					const linkElements = linkMatrix.getElements();
					linkElements.set(cluster.transformLink.slice(0, 16));
					inverseBindMatrix = Matrix4.createInverse(linkMatrix);
				}
				inverseBindMatrices.push(inverseBindMatrix);
			}
			return {
				jointNodeIndices: jointNodeIndices,
				inverseBindMatrices: inverseBindMatrices,
				jointMatrixArray: new System.Float32Array(jointNodeIndices.length * 16),
			};
		});

		// 이미지 서술 구성 헬퍼. (텍스처 id → 임베디드 이미지 바이트, FBX 는 상하 반전 필요)
		function createFbxImageDescription(textureId) {
			if (textureId === null) {
				return null;
			}
			const texture = sceneData.textureById.get(textureId);
			if (!texture || texture.videoId === null) {
				return null;
			}
			const video = sceneData.videoById.get(texture.videoId);
			if (!video || !video.contentBytes || video.contentBytes.length === 0) {
				return null;
			}
			return { bytes: video.contentBytes, mimeType: null, flipY: true };
		}

		this.#isDefaultMaterialDoubleSided = true;
		// 중립 머티리얼 서술 구성. (FBX phong → 비금속 + 스펙큘러/글로스 근사 경로)
		// - 불투명도가 1 보다 작은 재질은 공통 길에서 비치는 것이다. 면은 양면 그대로다. (FBX 의 면 버리기 Culling 은 재질이 아니라 모형 노드의 칸이라 읽지 않는다)
		const materialIdList = System.Array.from(sceneData.materialById.keys());
		const materialDescriptionList = materialIdList.map((materialId) => {
			const fbxMaterial = sceneData.materialById.get(materialId);
			const description = LitMaterial.createDefaultDescription();
			description.baseColorFactor = fbxMaterial.diffuseColor.slice(0, 3);
			description.opacity = fbxMaterial.opacity;
			description.baseColorImage = createFbxImageDescription(fbxMaterial.diffuseTextureId);
			description.normalImage = createFbxImageDescription(fbxMaterial.normalTextureId);
			description.specularImage = createFbxImageDescription(fbxMaterial.specularTextureId);
			description.glossinessImage = createFbxImageDescription(fbxMaterial.glossTextureId);
			return description;
		});

		// 지오메트리를 소유한 노드 조회 헬퍼. (스킨 메시 노드 → 머티리얼)
		function findNodeByGeometryId(geometryId) {
			for (const fbxNode of sceneData.nodeList) {
				if (fbxNode.geometryId === geometryId) {
					return fbxNode;
				}
			}
			return null;
		}

		// 스킨드 메시 → 중립 메시 서술 구성.
		const meshDescriptionList = [];
		for (let skinListIndex = 0; skinListIndex < skinIdList.length; ++skinListIndex) {
			const skinId = skinIdList[skinListIndex];
			const skinDeformer = sceneData.skinDeformerById.get(skinId);
			const geometry = sceneData.geometryById.get(skinDeformer.geometryId);
			if (!geometry) {
				continue;
			}

			// 정점별 스킨 영향 누적. (클러스터 로컬 조인트 인덱스 + 가중치)
			const influencesPerVertex = new System.Array(geometry.originalVertexCount);
			for (let vertexIndex = 0; vertexIndex < geometry.originalVertexCount; ++vertexIndex) {
				influencesPerVertex[vertexIndex] = [];
			}
			for (let clusterLocalIndex = 0; clusterLocalIndex < skinDeformer.clusterIds.length; ++clusterLocalIndex) {
				const cluster = sceneData.clusterById.get(skinDeformer.clusterIds[clusterLocalIndex]);
				if (!cluster) {
					continue;
				}
				for (let influenceIndex = 0; influenceIndex < cluster.vertexIndices.length; ++influenceIndex) {
					const vertexIndex = cluster.vertexIndices[influenceIndex];
					const weight = influenceIndex < cluster.weights.length ? cluster.weights[influenceIndex] : 0;
					if (vertexIndex >= 0 && vertexIndex < geometry.originalVertexCount) {
						influencesPerVertex[vertexIndex].push({ jointIndex: clusterLocalIndex, weight: weight });
					}
				}
			}

			// 정점별 상위 4개 선택 + 정규화.
			const vertexJointArray = new System.Uint16Array(geometry.originalVertexCount * 4);
			const vertexWeightArray = new System.Float32Array(geometry.originalVertexCount * 4);
			for (let vertexIndex = 0; vertexIndex < geometry.originalVertexCount; ++vertexIndex) {
				const influenceList = influencesPerVertex[vertexIndex];
				influenceList.sort((left, right) => right.weight - left.weight);
				let weightSum = 0;
				const usedCount = System.Math.min(4, influenceList.length);
				for (let slotIndex = 0; slotIndex < usedCount; ++slotIndex) {
					weightSum += influenceList[slotIndex].weight;
				}
				if (weightSum <= 0) {
					weightSum = 1;
				}
				for (let slotIndex = 0; slotIndex < usedCount; ++slotIndex) {
					vertexJointArray[vertexIndex * 4 + slotIndex] = influenceList[slotIndex].jointIndex;
					vertexWeightArray[vertexIndex * 4 + slotIndex] = influenceList[slotIndex].weight / weightSum;
				}
			}

			// 코너 단위(비인덱스)로 조인트/가중치 펼침.
			const cornerCount = geometry.cornerCount;
			const cornerJointArray = new System.Uint16Array(cornerCount * 4);
			const cornerWeightArray = new System.Float32Array(cornerCount * 4);
			for (let cornerIndex = 0; cornerIndex < cornerCount; ++cornerIndex) {
				const originalVertexIndex = geometry.originalVertexIndices[cornerIndex];
				if (originalVertexIndex < 0 || originalVertexIndex >= geometry.originalVertexCount) {
					continue;
				}
				for (let slotIndex = 0; slotIndex < 4; ++slotIndex) {
					cornerJointArray[cornerIndex * 4 + slotIndex] = vertexJointArray[originalVertexIndex * 4 + slotIndex];
					cornerWeightArray[cornerIndex * 4 + slotIndex] = vertexWeightArray[originalVertexIndex * 4 + slotIndex];
				}
			}

			// 머티리얼별 부분 메시. (삼각형의 머티리얼 번호는 소유 노드 materialIds 안의 자리, 번호마다 드로어블 하나)
			const ownerNode = findNodeByGeometryId(skinDeformer.geometryId);
			const ownerMaterialIds = ownerNode ? ownerNode.materialIds : [];
			const nodeIndex = ownerNode ? sceneData.nodeList.indexOf(ownerNode) : -1;
			const morphTargets = geometry.morphTargets ?? [];
			const subMeshList = SkinnedModel.splitFbxCornersByMaterial(geometry.materialIndexPerTriangle, {
				positions: geometry.positions,
				normals: geometry.normals,
				textureCoordinates: geometry.textureCoordinates,
				secondTextureCoordinates: geometry.secondTextureCoordinates,
				joints: cornerJointArray,
				weights: cornerWeightArray,
			});
			for (const subMesh of subMeshList) {
				const materialId = subMesh.localMaterialIndex < ownerMaterialIds.length ? ownerMaterialIds[subMesh.localMaterialIndex] : undefined;
				const materialIndex = materialId !== undefined ? materialIdList.indexOf(materialId) : -1;
				meshDescriptionList.push({
					positions: subMesh.positions,
					normals: subMesh.normals,
					textureCoordinates: subMesh.textureCoordinates,
					secondTextureCoordinates: subMesh.secondTextureCoordinates,
					joints: subMesh.joints,
					weights: subMesh.weights,
					indices: null,
					skinIndex: skinListIndex,
					materialIndex: materialIndex,
					materialName: materialIndex !== -1 ? sceneData.materialById.get(materialId).name : "",
					nodeIndex: nodeIndex,
					morphTargets: splitFbxMorphTargets(morphTargets, geometry.materialIndexPerTriangle, subMesh.localMaterialIndex),
					morphWeights: System.Float32Array.from(morphTargets, (morphTarget) => morphTarget.weight),
				});
			}
		}

		// 애니메이션 구성. (회전 채널은 오일러 도 → 사전회전 합성 쿼터니언 4성분으로 변환)
		this.#animationList = sceneData.animationList.map((fbxAnimation) => {
			const channels = convertFbxAnimationChannels(sceneData, fbxAnimation.channels.map((channel) => ({ nodeIndex: channel.nodeIndex, channel: channel })));
			return { name: fbxAnimation.name, duration: fbxAnimation.duration, channels: channels };
		});

		if (this.#animationList.length > 0) {
			this.#currentAnimation = this.#animationList[0];
		}
		return { meshDescriptionList: meshDescriptionList, materialDescriptionList: materialDescriptionList };
	}

	//==============================================================================
	// FBX 코너를 머티리얼별로 나누기. (정적, 비인덱스 코너 배열, GL 무관)
	// - 메시 하나에 머티리얼이 여럿이면 머티리얼마다 부분 메시로 나눠 그린다. (three.js FBXLoader 의 그룹, 유니티와 언리얼의 서브메시)
	// - 부분 메시는 머티리얼 번호가 작은 것부터, 삼각형 차례는 원래대로. 번호가 하나뿐이면 배열을 그대로 쓴다.
	//==============================================================================
	/**
	 * @param { Int32Array } materialIndexPerTriangle 삼각형마다 머티리얼 번호. (소유 노드 materialIds 안의 자리)
	 * @param { { positions: Float32Array, normals: Float32Array, textureCoordinates: Float32Array, secondTextureCoordinates: (Float32Array | null | undefined), joints: Uint16Array, weights: Float32Array } } cornerArrays 코너마다 위치 3, 노멀 3, UV 2, 2 번 UV 2(없으면 null), 조인트 4, 가중치 4.
	 * @returns { object[] } 부분 메시 목록. (localMaterialIndex 와 cornerArrays 와 같은 칸)
	 * @example <caption>삼각형 셋 가운데 가운데 것만 재질 1 (부분 메시 둘, 삼각형 2개와 1개)</caption>
	 * import { SkinnedModel } from "./build/vanilla.js";
	 * const cornerCount = 9;
	 * const subMeshList = SkinnedModel.splitFbxCornersByMaterial(new Int32Array([0, 1, 0]), {
	 * 	positions: new Float32Array(cornerCount * 3).map((value, index) => index),
	 * 	normals: new Float32Array(cornerCount * 3),
	 * 	textureCoordinates: new Float32Array(cornerCount * 2),
	 * 	joints: new Uint16Array(cornerCount * 4),
	 * 	weights: new Float32Array(cornerCount * 4),
	 * });
	 * console.log(subMeshList.length, subMeshList[0].localMaterialIndex, subMeshList[0].positions.length / 9, subMeshList[1].positions[0]); // 2 0 2 9
	 */
	static splitFbxCornersByMaterial(materialIndexPerTriangle, cornerArrays) {
		const triangleCount = materialIndexPerTriangle.length;
		const triangleCountByMaterial = new System.Map();
		for (let triangleIndex = 0; triangleIndex < triangleCount; ++triangleIndex) {
			const localMaterialIndex = materialIndexPerTriangle[triangleIndex];
			triangleCountByMaterial.set(localMaterialIndex, (triangleCountByMaterial.get(localMaterialIndex) || 0) + 1);
		}
		const localMaterialIndexList = System.Array.from(triangleCountByMaterial.keys()).sort((left, right) => left - right);
		if (localMaterialIndexList.length <= 1) {
			return [{ localMaterialIndex: localMaterialIndexList.length === 1 ? localMaterialIndexList[0] : 0, ...cornerArrays }];
		}
		const componentCountByName = { positions: 3, normals: 3, textureCoordinates: 2, secondTextureCoordinates: 2, joints: 4, weights: 4 };
		return localMaterialIndexList.map((localMaterialIndex) => {
			const subCornerCount = triangleCountByMaterial.get(localMaterialIndex) * 3;
			const subMesh = { localMaterialIndex: localMaterialIndex };
			for (const arrayName of System.Object.keys(componentCountByName)) {
				const componentCount = componentCountByName[arrayName];
				const sourceArray = cornerArrays[arrayName];
				if (sourceArray === null || sourceArray === undefined) {
					subMesh[arrayName] = null;
					continue;
				}
				const targetArray = new sourceArray.constructor(subCornerCount * componentCount);
				const triangleStride = componentCount * 3;
				let targetOffset = 0;
				for (let triangleIndex = 0; triangleIndex < triangleCount; ++triangleIndex) {
					if (materialIndexPerTriangle[triangleIndex] !== localMaterialIndex) {
						continue;
					}
					targetArray.set(sourceArray.subarray(triangleIndex * triangleStride, (triangleIndex + 1) * triangleStride), targetOffset);
					targetOffset += triangleStride;
				}
				subMesh[arrayName] = targetArray;
			}
			return subMesh;
		});
	}

	//==============================================================================
	// 애니메이션 FBX 추가 로드. (본 이름 매칭 리타게팅, Mixamo 애니메이션 전용 FBX)
	// - 동일 스켈레톤을 전제로, 채널을 현재 모델의 노드 인덱스로 재지정해 클립을 추가한다.
	// - ignoreTranslation: 루트 모션이 박힌 클립에서 이동 채널을 버린다. (게임 로직이 위치를 제어할 때)
	//==============================================================================
	/**
	 * @param { string } url 애니메이션 FBX 파일 주소.
	 * @param { string } clipName 더할 클립 이름. (채널이 있는 스택이 하나면 이 이름, 여럿이면 스택마다 "이 이름/스택 이름")
	 * @param { boolean } ignoreTranslation 참이면 이동 채널을 버린다. (기본 false)
	 */
	async addAnimationsFromFbxUrl(url, clipName, ignoreTranslation = false) {
		const sceneData = await FbxLoader.loadFromUrl(url);
		this.addAnimationsFromFbxSceneData(sceneData, clipName, ignoreTranslation);
	}

	//==============================================================================
	// 애니메이션 FBX 추가. (바이트, addAnimationsFromFbxUrl 의 fetch 뒤 부분)
	//==============================================================================
	/**
	 * @param { ArrayBuffer } arrayBuffer 애니메이션 FBX 파일 바이트.
	 * @param { string } clipName 더할 클립 이름. (채널이 있는 스택이 하나면 이 이름, 여럿이면 스택마다 "이 이름/스택 이름")
	 * @param { boolean } ignoreTranslation 참이면 이동 채널을 버린다. (기본 false)
	 */
	async addAnimationsFromFbxBytes(arrayBuffer, clipName, ignoreTranslation = false) {
		const sceneData = await new FbxLoader().parse(arrayBuffer);
		this.addAnimationsFromFbxSceneData(sceneData, clipName, ignoreTranslation);
	}

	//==============================================================================
	// 애니메이션 FBX 추가. (FbxLoader 가 읽은 중간 표현, 본 이름 매칭 리타게팅)
	//==============================================================================
	/**
	 * @param { object } sceneData FbxLoader 가 읽은 중간 표현.
	 * @param { string } clipName 더할 클립 이름. (채널이 있는 스택이 하나면 이 이름, 여럿이면 스택마다 "이 이름/스택 이름")
	 * @param { boolean } ignoreTranslation 참이면 이동 채널을 버린다. (기본 false)
	 */
	addAnimationsFromFbxSceneData(sceneData, clipName, ignoreTranslation = false) {
		const nodeIndexByName = mapFbxNodeNames(this.getNodeList());
		// 채널이 있는 스택만 클립이 된다. (스택이 여럿이면 스택마다 제 이름의 클립)
		const channelAnimationList = sceneData.animationList.filter((fbxAnimation) => fbxAnimation.channels.length > 0);
		for (let stackIndex = 0; stackIndex < channelAnimationList.length; ++stackIndex) {
			const fbxAnimation = channelAnimationList[stackIndex];
			let channels = convertFbxAnimationChannels(sceneData, retargetFbxChannels(sceneData, fbxAnimation, nodeIndexByName).flatMap((target) => {
				if (target.channel.path !== "weights") {
					return [target];
				}
				// 모프 가중치는 타깃의 이름으로 다시 맞춘다. (이 모형의 그 노드에 같은 이름의 타깃이 없으면 뺀다)
				const drawable = this.#drawableList.find((candidate) => candidate.nodeIndex === target.nodeIndex);
				const sourceGeometry = sceneData.geometryById.get(sceneData.nodeList[target.channel.nodeIndex].geometryId);
				const readNames = (morphTargetList) => (morphTargetList ?? []).map((morphTarget) => morphTarget.name);
				const channel = drawable !== undefined && sourceGeometry !== undefined ? retargetFbxMorphChannel(target.channel, readNames(sourceGeometry.morphTargets), readNames(drawable.morphTargetList)) : null;
				return channel !== null ? [{ nodeIndex: target.nodeIndex, channel: channel }] : [];
			}));
			if (ignoreTranslation) {
				channels = channels.filter((channel) => channel.path !== "translation");
			}
			const animationName = createFbxClipName(clipName, fbxAnimation.name, stackIndex, channelAnimationList.length);
			const animation = { name: animationName, duration: fbxAnimation.duration, channels: channels };
			// 같은 이름 클립은 그 자리를 바꾼다. (클립 목록은 자산의 인스턴스들이 나눠 써, 인스턴스마다 더해도 한 벌만 남는다)
			const sameNameIndex = this.#animationList.findIndex((existingAnimation) => existingAnimation.name === animationName);
			if (sameNameIndex >= 0) {
				this.#animationList[sameNameIndex] = animation;
				if (this.#currentAnimation && this.#currentAnimation.name === animationName) {
					this.#currentAnimation = animation;
				}
			}
			else {
				this.#animationList.push(animation);
			}
		}
	}

	//==============================================================================
	// 중립 메시/머티리얼 서술 업로드. (공용, Material 생성 + VAO/드로어블 구성)
	// - 예전 자산은 먼저 놓는다. (destroy, 다시 불러도 새지 않는다)
	// - 올린 버퍼, 머티리얼, 모프 텍스처와 지금 노드, 스킨, 클립을 새 자산(SkinnedModelAsset, 참조 수 1)으로 묶고 이 모델이 그 첫 인스턴스가 된다.
	//==============================================================================
	/**
	 * @param { object[] } meshDescriptionList 중립 메시 서술 목록.
	 * @param { object[] } materialDescriptionList 중립 머티리얼 서술 목록. (메시의 materialIndex 가 가리키고, 없으면 기본 머티리얼)
	 */
	async uploadMeshesAndMaterials(meshDescriptionList, materialDescriptionList) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const shaderProgram = this.getShaderProgram();
		if (!webGL2RenderingContext) {
			throw new Error("SkinnedModel: no rendering context to upload with.");
		}
		const contextLossCount = readContextLossCount(webGL2RenderingContext);
		this.destroy();
		const materialList = [];
		let defaultMaterial = null;
		try {
			for (const materialDescription of materialDescriptionList) {
				const material = await LitMaterial.createFromDescription(webGL2RenderingContext, shaderProgram, materialDescription);
				// 모형 파일의 바탕색과 빛남 그림은 sRGB 다. 값 그대로 올린 것(isColorData 를 켜지 않은 것)은 공통 길의 셰이더가 푼다. (전용 길은 값 그대로 읽는다)
				material.markEncodedColorTextures(isEncodedColorImage(materialDescription.baseColorImage), isEncodedColorImage(materialDescription.emissiveImage));
				materialList.push(material);
			}
			const defaultDescription = LitMaterial.createDefaultDescription();
			defaultDescription.isDoubleSided = this.#isDefaultMaterialDoubleSided;
			defaultMaterial = await LitMaterial.createFromDescription(webGL2RenderingContext, shaderProgram, defaultDescription);
		}
		catch (error) {
			// 그림 하나를 풀지 못하면 앞서 지은 재질의 텍스처도 남기지 않는다.
			materialList.forEach((material) => material.destroy());
			throw error;
		}
		const assetMaterialList = materialList.concat([defaultMaterial]);

		// 공통 길의 셰이더가 읽지만 스킨 모형의 꼭짓점에 없는 어트리뷰트의 값. (드로어블이 모두 같이 쓰는 작은 버퍼 하나)
		const constantAttributeBuffer = createConstantAttributeBuffer(webGL2RenderingContext);
		let bufferByteCount = CONSTANT_ATTRIBUTE_BYTE_COUNT;
		const templateDrawableList = [];
		for (const meshDescription of meshDescriptionList) {
			let normals = meshDescription.normals;
			if (!normals) {
				normals = this.generateSmoothNormals(meshDescription.positions, meshDescription.indices);
			}
			// 꼭짓점 버퍼. (셰이더와 상관없이 위치, 노멀, UV 가 있으면 UV, 관절, 가중치, 파일의 꼭짓점 색이 있으면 색 차례로 늘 짓는다)
			// - 버텍스 어레이는 엔진 표준 꼭짓점 꼴(ATTRIBUTE_LOCATIONS_3D, UV 는 12 의 xy, 2 번 UV 는 12 의 zw, 관절 5, 가중치 6)로 붙인다.
			//   그래서 표준 꼴을 읽는 프로그램이면 어느 셰이더로도 같은 버텍스 어레이로 그린다. 다른 꼴의 프로그램은 readDrawableVertexArray 가 따로 짓는다.
			const uvComponentCount = readUvComponentCount(meshDescription);
			let uvData = null;
			if (uvComponentCount === 2) {
				uvData = meshDescription.textureCoordinates;
			}
			else if (uvComponentCount === 4) {
				uvData = readUvData(meshDescription.textureCoordinates, meshDescription.secondTextureCoordinates, meshDescription.positions.length / 3);
			}
			const vertexArray = webGL2RenderingContext.createVertexArray();
			webGL2RenderingContext.bindVertexArray(vertexArray);
			const vertexBufferList = [];
			const vertexColors = readVertexColors(meshDescription);
			const colorData = vertexColors !== null ? encodeVertexColors(vertexColors, this.#colorSpace !== null ? this.#colorSpace : readEngineColorSpace()) : null;
			for (const dataArray of [meshDescription.positions, normals, uvData, meshDescription.joints, meshDescription.weights, colorData]) {
				if (dataArray === null) {
					continue;
				}
				const vertexBuffer = webGL2RenderingContext.createBuffer();
				webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, vertexBuffer);
				webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, dataArray, webGL2RenderingContext.STATIC_DRAW);
				vertexBufferList.push(vertexBuffer);
				bufferByteCount += dataArray.byteLength;
			}
			attachDrawableAttributes(webGL2RenderingContext, { vertexBufferList: vertexBufferList, meshDescription: meshDescription, indexBuffer: null }, readStandardVertexAttributeList());
			attachConstantAttributes(webGL2RenderingContext, constantAttributeBuffer);
			if (colorData !== null) {
				attachVertexColors(webGL2RenderingContext, vertexBufferList[vertexBufferList.length - 1]);
			}

			// 인덱스. (없는 메시는 drawArrays 로 출력)
			let indexCount = 0;
			let indexComponentType = 0;
			let indexBuffer = null;
			const isIndexed = meshDescription.indices !== null;
			if (isIndexed) {
				indexBuffer = webGL2RenderingContext.createBuffer();
				webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, indexBuffer);
				webGL2RenderingContext.bufferData(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, meshDescription.indices, webGL2RenderingContext.STATIC_DRAW);
				indexCount = meshDescription.indices.length;
				indexComponentType = meshDescription.indices instanceof System.Uint32Array ? webGL2RenderingContext.UNSIGNED_INT : webGL2RenderingContext.UNSIGNED_SHORT;
				bufferByteCount += meshDescription.indices.byteLength;
			}
			webGL2RenderingContext.bindVertexArray(null);

			// 바깥선 껍데기. (서술에 있는 메시만, 자리와 번호 버퍼만 더 올리고 UV, 관절, 가중치는 몸의 버퍼를 같이 읽는다)
			const outlineShellData = meshDescription.outlineShell ? createOutlineShellData(meshDescription, normals) : null;
			let outlineVertexArray = null;
			let outlineBuffer = null;
			let outlineIndexBuffer = null;
			if (outlineShellData !== null) {
				outlineVertexArray = webGL2RenderingContext.createVertexArray();
				webGL2RenderingContext.bindVertexArray(outlineVertexArray);
				outlineBuffer = webGL2RenderingContext.createBuffer();
				webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, outlineBuffer);
				webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, outlineShellData.vertexData, webGL2RenderingContext.STATIC_DRAW);
				outlineIndexBuffer = webGL2RenderingContext.createBuffer();
				webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, outlineIndexBuffer);
				webGL2RenderingContext.bufferData(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, outlineShellData.indexData, webGL2RenderingContext.STATIC_DRAW);
				attachOutlineShell(webGL2RenderingContext, { vertexBufferList: vertexBufferList, meshDescription: meshDescription }, outlineBuffer, outlineIndexBuffer, constantAttributeBuffer);
				webGL2RenderingContext.bindVertexArray(null);
				bufferByteCount += outlineShellData.vertexData.byteLength + outlineShellData.indexData.byteLength;
			}

			const material = meshDescription.materialIndex >= 0 && materialList[meshDescription.materialIndex] ? materialList[meshDescription.materialIndex] : defaultMaterial;
			const morphTargetList = meshDescription.morphTargets ? meshDescription.morphTargets.slice() : [];
			templateDrawableList.push({
				vertexArray: vertexArray,
				vertexBufferList: vertexBufferList,
				isIndexed: isIndexed,
				indexBuffer: indexBuffer,
				indexCount: indexCount,
				indexComponentType: indexComponentType,
				indexByteOffset: 0,
				wireframeIndexBuffer: null,
				wireframeIndexCount: 0,
				wireframeIndexComponentType: 0,
				vertexCount: meshDescription.positions.length / 3,
				material: material,
				materialName: meshDescription.materialName !== undefined ? meshDescription.materialName : "",
				skinIndex: meshDescription.skinIndex,
				nodeIndex: meshDescription.nodeIndex !== undefined ? meshDescription.nodeIndex : -1,
				meshDescription: meshDescription,
				morphTargetList: morphTargetList,
				morphWeights: meshDescription.morphWeights ? new System.Float32Array(meshDescription.morphWeights) : new System.Float32Array(0),
				morphTexture: null,
				morphRowsPerTarget: 0,
				morphTextureWidth: 0,
				isMorphTextureShared: false,
				isMorphDirty: morphTargetList.length > 0,
				outlineVertexArray: outlineVertexArray,
				outlineBuffer: outlineBuffer,
				outlineIndexBuffer: outlineIndexBuffer,
				outlineIndexCount: outlineShellData !== null ? outlineShellData.indexData.length : 0,
				outlineMorphTexture: null,
				jointBounds: readJointBounds(meshDescription),
				morphReach: readMorphReach(morphTargetList, meshDescription.positions.length / 3),
				mesh: null,
			});
		}

		// 모프 텍스처는 원형에 한 번 올려 인스턴스들이 나눠 쓴다.
		for (const templateDrawable of templateDrawableList) {
			if (templateDrawable.isMorphDirty) {
				this.uploadMorphTargets(templateDrawable);
				if (templateDrawable.morphTexture) {
					bufferByteCount += templateDrawable.morphTextureWidth * templateDrawable.morphRowsPerTarget * 2 * templateDrawable.morphTargetList.length * 16 * (templateDrawable.outlineMorphTexture !== null ? 2 : 1);
				}
			}
		}

		// 자산으로 묶고 첫 인스턴스로 붙는다.
		const skinnedModelAsset = new SkinnedModelAsset(webGL2RenderingContext, shaderProgram, {
			drawableList: templateDrawableList,
			materialList: assetMaterialList,
			nodeList: this.#nodeList.map(createInstanceNode),
			rootNodeIndices: this.#rootNodeIndices.slice(),
			skinList: this.#skinList.map(createInstanceSkin),
			animationList: this.#animationList,
			bufferByteCount: bufferByteCount,
			constantAttributeBuffer: constantAttributeBuffer,
			contextLossCount: contextLossCount,
		});
		this.#attachAsset(skinnedModelAsset);
	}

	//==============================================================================
	// 와이어프레임 인덱스 업로드. (삼각형 인덱스 → 중복 없는 모서리 선 인덱스, 비인덱스 메시는 삼각형별 3변)
	// - 드로어블의 버텍스 어레이와 무관한 별도 엘리먼트 버퍼. 렌더러가 선 출력 시 잠시 바꿔 끼운다.
	// - 이미 올린 선 버퍼가 있으면 지우고 새로 올린다.
	//==============================================================================
	/**
	 * @param { object } drawable 선 인덱스를 올릴 드로어블.
	 */
	uploadWireframeIndices(drawable) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		if (drawable.wireframeIndexBuffer) {
			webGL2RenderingContext.deleteBuffer(drawable.wireframeIndexBuffer);
			drawable.wireframeIndexBuffer = null;
		}
		const vertexCount = drawable.vertexCount;
		const edgeList = SkinnedModel.buildWireframeEdgeList(drawable.meshDescription.indices, vertexCount);
		const useUnsignedInt = vertexCount > 65535;
		const wireframeIndices = useUnsignedInt ? new System.Uint32Array(edgeList) : new System.Uint16Array(edgeList);
		const wireframeIndexBuffer = webGL2RenderingContext.createBuffer();
		webGL2RenderingContext.bindVertexArray(null);
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, wireframeIndexBuffer);
		webGL2RenderingContext.bufferData(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, wireframeIndices, webGL2RenderingContext.STATIC_DRAW);
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, null);
		drawable.wireframeIndexBuffer = wireframeIndexBuffer;
		drawable.wireframeIndexCount = wireframeIndices.length;
		drawable.wireframeIndexComponentType = useUnsignedInt ? webGL2RenderingContext.UNSIGNED_INT : webGL2RenderingContext.UNSIGNED_SHORT;
	}

	//==============================================================================
	// 와이어프레임 모서리 목록 만들기. (정적, GL 무관, 인덱스 쌍 목록)
	//==============================================================================
	/**
	 * @param { Uint16Array | Uint32Array | null } triangleIndices 삼각형 인덱스. (null 이면 정점 셋씩 삼각형으로 본다)
	 * @param { number } vertexCount 정점 수.
	 * @returns { number[] } 중복 없는 모서리의 정점 인덱스 쌍을 이어 놓은 목록.
	 */
	static buildWireframeEdgeList(triangleIndices, vertexCount) {
		const edgeList = [];
		if (triangleIndices) {
			const edgeKeySet = new System.Set();
			const triangleCount = triangleIndices.length / 3;
			for (let triangleIndex = 0; triangleIndex < triangleCount; ++triangleIndex) {
				for (let cornerIndex = 0; cornerIndex < 3; ++cornerIndex) {
					const indexA = triangleIndices[triangleIndex * 3 + cornerIndex];
					const indexB = triangleIndices[triangleIndex * 3 + (cornerIndex + 1) % 3];
					const minimumIndex = System.Math.min(indexA, indexB);
					const maximumIndex = System.Math.max(indexA, indexB);
					const edgeKey = minimumIndex * vertexCount + maximumIndex;
					if (edgeKeySet.has(edgeKey)) {
						continue;
					}
					edgeKeySet.add(edgeKey);
					edgeList.push(minimumIndex, maximumIndex);
				}
			}
		}
		else {
			for (let vertexIndex = 0; vertexIndex + 2 < vertexCount; vertexIndex += 3) {
				edgeList.push(vertexIndex, vertexIndex + 1, vertexIndex + 1, vertexIndex + 2, vertexIndex + 2, vertexIndex);
			}
		}
		return edgeList;
	}

	//==============================================================================
	// 모프 타깃 업로드. (드로어블의 델타 목록 → RGBA32F 텍스처, 타깃마다 위치 블록 + 노멀 블록)
	// - 텍셀 인덱스 = 정점 인덱스. 블록 시작 행 = 타깃 인덱스 x 2 x 타깃당 행 수.
	//==============================================================================
	/**
	 * @param { object } drawable 모프 텍스처를 올릴 드로어블. (타깃이 없으면 텍스처를 지운다, 자산과 나눠 쓰던 텍스처면 건드리지 않고 이 드로어블 것을 새로 짓는다)
	 */
	uploadMorphTargets(drawable) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		if (drawable.isMorphTextureShared) {
			drawable.morphTexture = null;
			drawable.outlineMorphTexture = null;
			drawable.isMorphTextureShared = false;
		}
		const targetCount = drawable.morphTargetList.length;
		const vertexCount = drawable.vertexCount;
		if (targetCount === 0 || vertexCount === 0) {
			if (drawable.morphTexture) {
				webGL2RenderingContext.deleteTexture(drawable.morphTexture);
				drawable.morphTexture = null;
			}
			if (drawable.outlineMorphTexture) {
				webGL2RenderingContext.deleteTexture(drawable.outlineMorphTexture);
				drawable.outlineMorphTexture = null;
			}
			drawable.isMorphDirty = false;
			this.#syncDrawable(drawable);
			return;
		}
		const morphTexelData = SkinnedModel.buildMorphTexelData(drawable.morphTargetList, vertexCount);
		const textureWidth = morphTexelData.textureWidth;
		const rowsPerTarget = morphTexelData.rowsPerTarget;
		const textureHeight = rowsPerTarget * 2 * targetCount;
		const texelData = morphTexelData.texelData;
		if (!drawable.morphTexture) {
			drawable.morphTexture = webGL2RenderingContext.createTexture();
		}
		writeMorphTexture(webGL2RenderingContext, drawable.morphTexture, textureWidth, textureHeight, texelData);
		// 껍데기의 노멀 칸은 미는 쪽이라 노멀 델타를 더하지 않는다. (노멀 델타가 없으면 몸의 텍스처를 같이 읽는다)
		if (drawable.outlineVertexArray && drawable.morphTargetList.some((morphTarget) => Boolean(morphTarget.normalDeltas))) {
			const blockLength = rowsPerTarget * textureWidth * 4;
			for (let targetIndex = 0; targetIndex < targetCount; ++targetIndex) {
				texelData.fill(0, (targetIndex * 2 + 1) * blockLength, (targetIndex * 2 + 2) * blockLength);
			}
			if (!drawable.outlineMorphTexture) {
				drawable.outlineMorphTexture = webGL2RenderingContext.createTexture();
			}
			writeMorphTexture(webGL2RenderingContext, drawable.outlineMorphTexture, textureWidth, textureHeight, texelData);
		}
		drawable.morphRowsPerTarget = rowsPerTarget;
		drawable.morphTextureWidth = textureWidth;
		drawable.isMorphDirty = false;
		this.#syncDrawable(drawable);
	}

	//==============================================================================
	// 드로어블의 공통 길 모형을 모프 상태에 맞추기. (자산의 원형 드로어블은 모형이 없다)
	//==============================================================================
	#syncDrawable(drawable) {
		if (drawable.mesh) {
			syncDrawableMesh(drawable);
		}
	}

	//==============================================================================
	// 모프 텍셀 데이터 만들기. (정적, GL 무관, 텍스처 가로, 타깃당 행 수, RGBA 실수 배열)
	//==============================================================================
	/**
	 * @param { object[] } morphTargetList 모프 타깃 목록. ([{ name, positionDeltas, normalDeltas }])
	 * @param { number } vertexCount 정점 수.
	 * @returns { { textureWidth: number, rowsPerTarget: number, texelData: Float32Array } } 텍스처 가로(정점 수와 2048 가운데 작은 값, 최소 1), 타깃당 행 수, RGBA 실수 텍셀 배열.
	 */
	static buildMorphTexelData(morphTargetList, vertexCount) {
		const targetCount = morphTargetList.length;
		const textureWidth = System.Math.max(1, System.Math.min(vertexCount, MORPH_TEXTURE_WIDTH));
		const rowsPerTarget = System.Math.ceil(vertexCount / textureWidth);
		const textureHeight = rowsPerTarget * 2 * targetCount;
		const texelData = new System.Float32Array(textureWidth * textureHeight * 4);
		for (let targetIndex = 0; targetIndex < targetCount; ++targetIndex) {
			const morphTarget = morphTargetList[targetIndex];
			const positionBlockOffset = targetIndex * 2 * rowsPerTarget * textureWidth;
			const normalBlockOffset = positionBlockOffset + rowsPerTarget * textureWidth;
			for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
				const positionTexelOffset = (positionBlockOffset + vertexIndex) * 4;
				texelData[positionTexelOffset] = morphTarget.positionDeltas[vertexIndex * 3];
				texelData[positionTexelOffset + 1] = morphTarget.positionDeltas[vertexIndex * 3 + 1];
				texelData[positionTexelOffset + 2] = morphTarget.positionDeltas[vertexIndex * 3 + 2];
				if (morphTarget.normalDeltas) {
					const normalTexelOffset = (normalBlockOffset + vertexIndex) * 4;
					texelData[normalTexelOffset] = morphTarget.normalDeltas[vertexIndex * 3];
					texelData[normalTexelOffset + 1] = morphTarget.normalDeltas[vertexIndex * 3 + 1];
					texelData[normalTexelOffset + 2] = morphTarget.normalDeltas[vertexIndex * 3 + 2];
				}
			}
		}
		return { textureWidth: textureWidth, rowsPerTarget: rowsPerTarget, texelData: texelData };
	}

	//==============================================================================
	// 모프 타깃 추가. (프로그램 생성, 정점별 위치 델타 [+ 노멀 델타], 다음 update() 에서 업로드)
	//==============================================================================
	/**
	 * @param { number } drawableIndex 드로어블 번호. (없으면 오류를 던진다)
	 * @param { string } targetName 타깃 이름. (setMorphWeight 가 이 이름으로 찾는다)
	 * @param { Float32Array } positionDeltas 정점마다 위치 델타 x, y, z. (길이가 정점 수 x 3 이 아니면 오류를 던진다)
	 * @param { Float32Array | null } normalDeltas 정점마다 노멀 델타 x, y, z. (null 이면 노멀은 그대로)
	 * @example <caption>코드로 모프 타깃을 만들어 반만 걸기</caption>
	 * import { SkinnedModel } from "./build/vanilla.js";
	 *
	 * const canvas = document.createElement("canvas");
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const skinnedModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb");
	 * const drawableList = skinnedModel.getDrawableList();
	 * const vertexCount = drawableList[0].vertexCount;
	 * const positionDeltas = new Float32Array(vertexCount * 3);
	 * for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
	 * 	positionDeltas[vertexIndex * 3 + 1] = 5;
	 * }
	 * skinnedModel.addMorphTarget(0, "lift", positionDeltas);
	 * skinnedModel.setMorphWeight("lift", 0.5);
	 * skinnedModel.update(0);
	 * const weight = skinnedModel.getMorphWeight("lift");
	 * console.log(weight);
	 */
	addMorphTarget(drawableIndex, targetName, positionDeltas, normalDeltas = null) {
		const drawable = this.#drawableList[drawableIndex];
		if (!drawable) {
			throw new Error(`SkinnedModel: drawable ${drawableIndex} not found.`);
		}
		if (drawable.morphTargetList.length >= MORPH_TARGET_MAXIMUM) {
			throw new Error(`SkinnedModel: morph target limit ${MORPH_TARGET_MAXIMUM} exceeded.`);
		}
		if (positionDeltas.length !== drawable.vertexCount * 3) {
			throw new Error(`SkinnedModel: morph target "${targetName}" delta count mismatch.`);
		}
		// 타깃 목록은 자산과 나눠 쓰므로 베낀 뒤 더한다. (이 인스턴스만 갈라진다)
		drawable.morphTargetList = drawable.morphTargetList.concat([{ name: targetName, positionDeltas: positionDeltas, normalDeltas: normalDeltas }]);
		const morphWeights = new System.Float32Array(drawable.morphTargetList.length);
		morphWeights.set(drawable.morphWeights);
		drawable.morphWeights = morphWeights;
		drawable.morphReach = readMorphReach(drawable.morphTargetList, drawable.vertexCount);
		drawable.isMorphDirty = true;
	}

	//==============================================================================
	// 모프 가중치 설정. (이름 일치 타깃 전부, 드로어블 여러 개가 같은 이름을 가질 수 있음)
	//==============================================================================
	/**
	 * @param { string } targetName 타깃 이름.
	 * @param { number } weight 가중치. (0 이면 꺼지고 1 이면 델타 그대로)
	 */
	setMorphWeight(targetName, weight) {
		for (const drawable of this.#drawableList) {
			for (let targetIndex = 0; targetIndex < drawable.morphTargetList.length; ++targetIndex) {
				if (drawable.morphTargetList[targetIndex].name === targetName) {
					drawable.morphWeights[targetIndex] = weight;
				}
			}
		}
	}

	//==============================================================================
	// 모프 가중치 반환. (첫 일치 타깃, 없으면 0)
	//==============================================================================
	/**
	 * @param { string } targetName 타깃 이름.
	 * @returns { number } 첫 일치 타깃의 가중치. (없으면 0)
	 */
	getMorphWeight(targetName) {
		for (const drawable of this.#drawableList) {
			for (let targetIndex = 0; targetIndex < drawable.morphTargetList.length; ++targetIndex) {
				if (drawable.morphTargetList[targetIndex].name === targetName) {
					return drawable.morphWeights[targetIndex];
				}
			}
		}
		return 0;
	}

	//==============================================================================
	// 머티리얼 교체. (드로어블 단위, 외부 텍스처로 만든 머티리얼 인스턴스 적용)
	//==============================================================================
	/**
	 * @param { number } drawableIndex 드로어블 번호. (없으면 오류를 던진다)
	 * @param { Material } material 바꿔 넣을 머티리얼. (destroy 가 지우지 않는다)
	 */
	setMaterial(drawableIndex, material) {
		const drawable = this.#drawableList[drawableIndex];
		if (!drawable) {
			throw new Error(`SkinnedModel: drawable ${drawableIndex} not found.`);
		}
		drawable.material = material;
	}

	//==============================================================================
	// 이 인스턴스의 머티리얼 반환. (유니티 Renderer.material, 처음 부르면 지금 머티리얼의 사본으로 갈라져 이 드로어블에 낀다)
	// - 사본은 텍스처를 빌려 쓰고 값만 따로다. 값을 바꿔도 같은 자산을 쓰는 다른 인스턴스는 그대로다. 사본은 이 모델의 destroy 가 지운다.
	// - 이미 이 인스턴스의 사본이면 그것을 돌려준다.
	//==============================================================================
	/**
	 * @param { number } drawableIndex 드로어블 번호. (없으면 오류를 던진다)
	 * @returns { Material } 이 인스턴스만 쓰는 머티리얼.
	 * @example <caption>여러 마리 가운데 한 마리만 붉게</caption>
	 * import { SkinnedModel } from "./build/vanilla.js";
	 *
	 * const canvas = document.createElement("canvas");
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const blueFox = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb");
	 * const redFox = blueFox.createInstance();
	 * redFox.getMaterial(0).setBaseColorFactor([1, 0.3, 0.3]);
	 * console.log(blueFox.getSharedMaterial(0).getBaseColorFactor().join(", "), redFox.getSharedMaterial(0).getBaseColorFactor().join(", "));
	 * redFox.destroy();
	 * blueFox.destroy();
	 */
	getMaterial(drawableIndex) {
		const drawable = this.#drawableList[drawableIndex];
		if (!drawable) {
			throw new Error(`SkinnedModel: drawable ${drawableIndex} not found.`);
		}
		if (!this.#instanceMaterialList.includes(drawable.material)) {
			const instanceMaterial = drawable.material.createInstance();
			this.#instanceMaterialList.push(instanceMaterial);
			drawable.material = instanceMaterial;
		}
		return drawable.material;
	}

	//==============================================================================
	// 낀 머티리얼 반환. (유니티 Renderer.sharedMaterial, 갈라지지 않는다. 자산의 원형이면 값을 바꿀 때 그 자산을 쓰는 모든 인스턴스가 바뀐다)
	//==============================================================================
	/**
	 * @param { number } drawableIndex 드로어블 번호. (없으면 오류를 던진다)
	 * @returns { Material } 지금 드로어블에 낀 머티리얼. (getMaterial 로 갈라졌으면 그 사본, setMaterial 로 바꿨으면 그것)
	 */
	getSharedMaterial(drawableIndex) {
		const drawable = this.#drawableList[drawableIndex];
		if (!drawable) {
			throw new Error(`SkinnedModel: drawable ${drawableIndex} not found.`);
		}
		return drawable.material;
	}

	//==============================================================================
	// 스무스 노멀 생성. (노멀 미보유 메시, 바인드 포즈 기준, 스키닝 회전은 셰이더에서 적용)
	//==============================================================================
	/**
	 * @param { Float32Array } positions 정점 위치 x, y, z 배열.
	 * @param { Uint16Array | Uint32Array | null } indices 삼각형 인덱스. (null 이면 정점 셋씩 삼각형으로 본다)
	 * @returns { Float32Array } 정점마다 면 노멀을 더해 정규화한 노멀 배열. (positions 와 같은 길이)
	 */
	generateSmoothNormals(positions, indices) {
		const normals = new System.Float32Array(positions.length);
		const triangleCount = indices ? indices.length / 3 : positions.length / 9;
		for (let triangleIndex = 0; triangleIndex < triangleCount; ++triangleIndex) {
			const indexA = (indices ? indices[triangleIndex * 3] : triangleIndex * 3) * 3;
			const indexB = (indices ? indices[triangleIndex * 3 + 1] : triangleIndex * 3 + 1) * 3;
			const indexC = (indices ? indices[triangleIndex * 3 + 2] : triangleIndex * 3 + 2) * 3;
			const edgeABX = positions[indexB] - positions[indexA];
			const edgeABY = positions[indexB + 1] - positions[indexA + 1];
			const edgeABZ = positions[indexB + 2] - positions[indexA + 2];
			const edgeACX = positions[indexC] - positions[indexA];
			const edgeACY = positions[indexC + 1] - positions[indexA + 1];
			const edgeACZ = positions[indexC + 2] - positions[indexA + 2];
			const faceNormalX = edgeABY * edgeACZ - edgeABZ * edgeACY;
			const faceNormalY = edgeABZ * edgeACX - edgeABX * edgeACZ;
			const faceNormalZ = edgeABX * edgeACY - edgeABY * edgeACX;
			normals[indexA] += faceNormalX;
			normals[indexA + 1] += faceNormalY;
			normals[indexA + 2] += faceNormalZ;
			normals[indexB] += faceNormalX;
			normals[indexB + 1] += faceNormalY;
			normals[indexB + 2] += faceNormalZ;
			normals[indexC] += faceNormalX;
			normals[indexC + 1] += faceNormalY;
			normals[indexC + 2] += faceNormalZ;
		}
		for (let vertexIndex = 0; vertexIndex < normals.length; vertexIndex += 3) {
			const normalLength = System.Math.sqrt(normals[vertexIndex] * normals[vertexIndex] + normals[vertexIndex + 1] * normals[vertexIndex + 1] + normals[vertexIndex + 2] * normals[vertexIndex + 2]);
			if (normalLength > 0) {
				normals[vertexIndex] /= normalLength;
				normals[vertexIndex + 1] /= normalLength;
				normals[vertexIndex + 2] /= normalLength;
			}
		}
		return normals;
	}

	//==============================================================================
	// 실수형 어트리뷰트 바인드. (신규 버퍼 생성 + 포인터 설정)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram 어트리뷰트 위치를 찾을 셰이더 프로그램.
	 * @param { string } attributeName 어트리뷰트 이름.
	 * @param { Float32Array } dataArray 정점 데이터.
	 * @param { number } componentCount 정점당 성분 수.
	 * @returns { WebGLBuffer | null } 지은 버퍼. (셰이더에 없는 어트리뷰트면 null)
	 */
	bindFloatAttribute(shaderProgram, attributeName, dataArray, componentCount) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const attributeLocation = shaderProgram.getAttributeLocation(attributeName);
		if (attributeLocation < 0) {
			return null;
		}
		const glBuffer = webGL2RenderingContext.createBuffer();
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, glBuffer);
		webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, dataArray, webGL2RenderingContext.STATIC_DRAW);
		webGL2RenderingContext.enableVertexAttribArray(attributeLocation);
		webGL2RenderingContext.vertexAttribPointer(attributeLocation, componentCount, webGL2RenderingContext.FLOAT, false, 0, 0);
		return glBuffer;
	}

	//==============================================================================
	// 정수형 어트리뷰트 바인드. (조인트 인덱스)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram 어트리뷰트 위치를 찾을 셰이더 프로그램.
	 * @param { string } attributeName 어트리뷰트 이름.
	 * @param { Uint16Array } dataArray 정점 데이터. (UNSIGNED_SHORT 로 읽는다)
	 * @param { number } componentCount 정점당 성분 수.
	 * @returns { WebGLBuffer | null } 지은 버퍼. (셰이더에 없는 어트리뷰트면 null)
	 */
	bindIntegerAttribute(shaderProgram, attributeName, dataArray, componentCount) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const attributeLocation = shaderProgram.getAttributeLocation(attributeName);
		if (attributeLocation < 0) {
			return null;
		}
		const glBuffer = webGL2RenderingContext.createBuffer();
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, glBuffer);
		webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, dataArray, webGL2RenderingContext.STATIC_DRAW);
		webGL2RenderingContext.enableVertexAttribArray(attributeLocation);
		webGL2RenderingContext.vertexAttribIPointer(attributeLocation, componentCount, webGL2RenderingContext.UNSIGNED_SHORT, 0, 0);
		return glBuffer;
	}

	//==============================================================================
	// 프로그램이 읽는 꼭짓점 꼴. (엔진 표준 꼴이면 null, 아니면 이름마다 자리와 정수 어트리뷰트인지)
	// - 표준 꼴: 이 프로그램이 읽는 스킨 모형 어트리뷰트가 모두 ATTRIBUTE_LOCATIONS_3D 의 자리이고 관절이 실수(vec4)다. 드로어블의 버텍스 어레이로 그대로 그린다.
	// - 옛 꼴(0 위치, 1 노멀, 2 vertexTextureCoordinate, 3 관절 uvec4, 4 가중치)이나 자리를 정하지 않은 사용자 정점 셰이더는 표준이 아니다.
	//   그런 프로그램은 readDrawableVertexArray 가 이름으로 찾은 자리와 형식에 맞춘 버텍스 어레이를 따로 지어 같은 버퍼로 그린다.
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram 링크한 프로그램.
	 * @returns { object | null } { key, attributeList }. (표준 꼴이면 null, key 는 꼴이 같은 프로그램끼리 같은 글, attributeList 는 { name, location, isInteger } 목록)
	 * @example <caption>엔진 프로그램은 표준 꼴, 옛 꼴로 쓴 정점 셰이더는 그 자리와 형식</caption>
	 * import { SkinnedModel, SkinnedModelRenderer, ShaderProgram, JOINT_BLOCK_GLSL } from "./build/vanilla.js";
	 *
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new SkinnedModelRenderer(webGL2RenderingContext);
	 * console.log(SkinnedModel.readVertexLayout(renderer.getShaderProgram())); // null
	 * const oldVertexShaderSource = `#version 300 es
	 * layout(location = 0) in vec3 vertexPosition;
	 * layout(location = 3) in uvec4 vertexJoints;
	 * layout(location = 4) in vec4 vertexWeights;
	 * uniform mat4 viewProjectionMatrix;
	 * ${JOINT_BLOCK_GLSL}
	 * void main() {
	 * 	mat4 skinMatrix = vertexWeights.x * jointMatrices[vertexJoints.x] + vertexWeights.y * jointMatrices[vertexJoints.y];
	 * 	gl_Position = viewProjectionMatrix * skinMatrix * vec4(vertexPosition, 1.0);
	 * }`;
	 * const fragmentShaderSource = `#version 300 es
	 * precision highp float;
	 * out vec4 outputColor;
	 * void main() {
	 * 	outputColor = vec4(1.0);
	 * }`;
	 * const oldProgram = new ShaderProgram(webGL2RenderingContext, oldVertexShaderSource, fragmentShaderSource);
	 * const vertexLayout = SkinnedModel.readVertexLayout(oldProgram);
	 * if (vertexLayout.key !== "vertexPosition=0,vertexJoints=3i,vertexWeights=4") {
	 * 	throw new Error("unexpected layout " + vertexLayout.key);
	 * }
	 */
	static readVertexLayout(shaderProgram) {
		const webGL2RenderingContext = shaderProgram.getWebGL2RenderingContext();
		const program = shaderProgram.getProgram();
		const integerNameSet = new System.Set();
		const activeAttributeCount = webGL2RenderingContext.getProgramParameter(program, webGL2RenderingContext.ACTIVE_ATTRIBUTES);
		for (let attributeIndex = 0; attributeIndex < activeAttributeCount; ++attributeIndex) {
			const activeInfo = webGL2RenderingContext.getActiveAttrib(program, attributeIndex);
			if (activeInfo && INTEGER_ATTRIBUTE_TYPE_LIST.includes(activeInfo.type)) {
				integerNameSet.add(activeInfo.name);
			}
		}
		const attributeList = [];
		let isStandard = true;
		for (const attributeName of SKINNED_VERTEX_ATTRIBUTE_NAME_LIST) {
			const location = shaderProgram.getAttributeLocation(attributeName);
			if (location < 0) {
				continue;
			}
			const isInteger = integerNameSet.has(attributeName);
			if (ATTRIBUTE_LOCATIONS_3D[attributeName] !== location || isInteger) {
				isStandard = false;
			}
			attributeList.push({ name: attributeName, location: location, isInteger: isInteger });
		}
		if (isStandard) {
			return null;
		}
		const key = attributeList.map((attribute) => {
			return attribute.name + "=" + attribute.location + (attribute.isInteger ? "i" : "");
		}).join(",");
		return { key: key, attributeList: attributeList };
	}

	//==============================================================================
	// 드로어블을 그릴 버텍스 어레이. (꼴이 null 이면 드로어블의 표준 꼴 버텍스 어레이, 아니면 그 꼴로 지은 것)
	// - 다른 꼴의 버텍스 어레이는 같은 꼭짓점 버퍼와 번호 버퍼를 그 꼴의 자리에 붙여 처음 쓸 때 짓고 자산이 꼴마다 하나씩 갖는다. (인스턴스끼리 나눠 쓰고 자산을 지울 때 같이 지운다)
	//==============================================================================
	/**
	 * @param { object } drawable 이 모델의 드로어블. (getDrawableList 의 원소)
	 * @param { object | null } vertexLayout SkinnedModel.readVertexLayout 이 낸 꼴.
	 * @returns { WebGLVertexArrayObject } 묶어 그릴 버텍스 어레이.
	 * @example <caption>자기 프로그램으로 드로어블 그리기 (옛 꼴의 정점 셰이더도 그 꼴의 버텍스 어레이로)</caption>
	 * import { SkinnedModel, SkinnedModelRenderer, ShaderProgram, JOINT_BLOCK_GLSL } from "./build/vanilla.js";
	 *
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new SkinnedModelRenderer(webGL2RenderingContext);
	 * const skinnedModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb", renderer);
	 * const maskVertexShaderSource = `#version 300 es
	 * layout(location = 0) in vec3 vertexPosition;
	 * layout(location = 3) in uvec4 vertexJoints;
	 * layout(location = 4) in vec4 vertexWeights;
	 * uniform mat4 viewProjectionMatrix;
	 * ${JOINT_BLOCK_GLSL}
	 * void main() {
	 * 	mat4 skinMatrix = vertexWeights.x * jointMatrices[vertexJoints.x] + vertexWeights.y * jointMatrices[vertexJoints.y] + vertexWeights.z * jointMatrices[vertexJoints.z] + vertexWeights.w * jointMatrices[vertexJoints.w];
	 * 	gl_Position = viewProjectionMatrix * skinMatrix * vec4(vertexPosition, 1.0);
	 * }`;
	 * const maskFragmentShaderSource = `#version 300 es
	 * precision highp float;
	 * out vec4 outputColor;
	 * void main() {
	 * 	outputColor = vec4(1.0);
	 * }`;
	 * const maskProgram = new ShaderProgram(webGL2RenderingContext, maskVertexShaderSource, maskFragmentShaderSource);
	 * const vertexLayout = SkinnedModel.readVertexLayout(maskProgram);
	 * maskProgram.useProgram();
	 * for (const drawable of skinnedModel.getDrawableList()) {
	 * 	webGL2RenderingContext.bindVertexArray(skinnedModel.readDrawableVertexArray(drawable, vertexLayout));
	 * 	if (drawable.isIndexed) {
	 * 		webGL2RenderingContext.drawElements(webGL2RenderingContext.TRIANGLES, drawable.indexCount, drawable.indexComponentType, drawable.indexByteOffset);
	 * 	}
	 * 	else {
	 * 		webGL2RenderingContext.drawArrays(webGL2RenderingContext.TRIANGLES, 0, drawable.vertexCount);
	 * 	}
	 * }
	 * webGL2RenderingContext.bindVertexArray(null);
	 * console.log(webGL2RenderingContext.getError()); // 0
	 */
	readDrawableVertexArray(drawable, vertexLayout) {
		const skinnedModelAsset = this.getAsset();
		if (vertexLayout === null || !skinnedModelAsset) {
			return drawable.vertexArray;
		}
		const foundVertexArray = skinnedModelAsset.findLayoutVertexArray(drawable.vertexArray, vertexLayout.key);
		if (foundVertexArray !== null) {
			return foundVertexArray;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const vertexArray = webGL2RenderingContext.createVertexArray();
		webGL2RenderingContext.bindVertexArray(vertexArray);
		attachDrawableAttributes(webGL2RenderingContext, drawable, vertexLayout.attributeList);
		webGL2RenderingContext.bindVertexArray(null);
		skinnedModelAsset.addLayoutVertexArray(drawable.vertexArray, vertexLayout.key, vertexArray);
		return vertexArray;
	}

	//==============================================================================
	// 애니메이션 재생. (크로스페이드)
	//==============================================================================
	/**
	 * @param { string } animationName 클립 이름. (지금 클립과 같거나 없으면 아무것도 하지 않는다, 같은 이름이 여럿이면 마지막 것)
	 * @param { number } fadeDuration 앞 클립에서 넘어가는 시간. (초, 기본 0.25)
	 * @example <caption>걷기에서 달리기로 0.4 초 동안 넘어가기</caption>
	 * import { SkinnedModel } from "./build/vanilla.js";
	 *
	 * const response = await fetch("examples/ancientmountain/assets/fox.glb");
	 * const arrayBuffer = await response.arrayBuffer();
	 * const glbChunks = SkinnedModel.readGlbChunks(arrayBuffer);
	 * const skinnedModel = SkinnedModel.createWithoutShaderProgram();
	 * skinnedModel.interpretContent(glbChunks.json, glbChunks.binaryBuffer);
	 * skinnedModel.playAnimation("Walk", 0);
	 * skinnedModel.update(1.0);
	 * skinnedModel.playAnimation("Run", 0.4);
	 * for (let frameIndex = 0; frameIndex < 30; ++frameIndex) {
	 * 	skinnedModel.update(1 / 60);
	 * }
	 * const skinList = skinnedModel.getSkinList();
	 * console.log(skinList[0].jointMatrixArray[12]);
	 */
	playAnimation(animationName, fadeDuration = 0.25) {
		if (this.#currentAnimation && this.#currentAnimation.name === animationName) {
			return;
		}
		let foundAnimation = null;
		for (const animation of this.#animationList) {
			if (animation.name === animationName) {
				foundAnimation = animation;
			}
		}
		if (!foundAnimation) {
			return;
		}
		this.#previousAnimation = this.#currentAnimation;
		this.#previousTime = this.#currentTime;
		this.#isPreviousLooped = this.#isLooped;
		this.#currentAnimation = foundAnimation;
		this.#currentTime = 0;
		this.#isLooped = true;
		this.#fadeDuration = fadeDuration;
		this.#fadeElapsed = 0;
	}

	//==============================================================================
	// 돌리는 클립의 시각 설정. (유니티 AnimationState.time, 다음 update 가 여기서부터 나아간다)
	// - 자세는 update 가 셈한다. 멈춘 자세 하나를 보려면 이것을 부른 뒤 update(0) 을 부른다. 크로스페이드 중이면 앞 클립을 놓고 이 클립의 자세만 남긴다.
	//==============================================================================
	/**
	 * @param { number } time 클립 시각. (초, 클립 길이를 넘으면 되감아 읽는다, 되풀이를 껐으면 끝 자세다)
	 * @example <caption>걷는 클립의 0.4 초 자세로 멈추기</caption>
	 * import { SkinnedModel } from "./build/vanilla.js";
	 *
	 * const response = await fetch("examples/ancientmountain/assets/fox.glb");
	 * const arrayBuffer = await response.arrayBuffer();
	 * const glbChunks = SkinnedModel.readGlbChunks(arrayBuffer);
	 * const skinnedModel = SkinnedModel.createWithoutShaderProgram();
	 * skinnedModel.interpretContent(glbChunks.json, glbChunks.binaryBuffer);
	 * skinnedModel.playAnimation("Walk", 0);
	 * skinnedModel.setAnimationTime(0.4);
	 * skinnedModel.update(0);
	 * if (skinnedModel.getAnimationTime() !== 0.4) {
	 * 	throw new Error("unexpected time");
	 * }
	 */
	setAnimationTime(time) {
		this.#currentTime = time;
		this.#previousAnimation = null;
	}

	//==============================================================================
	// 돌리는 클립의 되풀이 설정. (끄면 클립의 끝에서 그 자세로 멈춘다, 문 열기나 쓰러지기처럼 한 번만 도는 것)
	// - playAnimation 으로 다른 클립을 걸면 다시 되풀이한다. 끄려면 걸고 나서 부른다. 앞 클립은 제 되풀이대로 넘어가며 섞인다.
	// - 끝났는지는 getAnimationTime 이 클립의 길이에 닿았는지로 안다.
	//==============================================================================
	/**
	 * @param { boolean } isLoop 되풀이할지. (처음 true)
	 * @example <caption>한 번만 돌고 끝 자세로 멈추기</caption>
	 * import { SkinnedModel } from "./build/vanilla.js";
	 *
	 * const response = await fetch("examples/ancientmountain/assets/fox.glb");
	 * const arrayBuffer = await response.arrayBuffer();
	 * const glbChunks = SkinnedModel.readGlbChunks(arrayBuffer);
	 * const skinnedModel = SkinnedModel.createWithoutShaderProgram();
	 * skinnedModel.interpretContent(glbChunks.json, glbChunks.binaryBuffer);
	 * skinnedModel.playAnimation("Survey", 0);
	 * skinnedModel.setAnimationLoop(false);
	 * skinnedModel.update(60);
	 * const clip = skinnedModel.getAnimationList().find((animation) => animation.name === "Survey");
	 * if (skinnedModel.getAnimationTime() !== clip.duration) {
	 * 	throw new Error("the clip did not stop at its end");
	 * }
	 */
	setAnimationLoop(isLoop) {
		this.#isLooped = isLoop;
	}

	//==============================================================================
	// 돌리는 클립이 되풀이하는지.
	//==============================================================================
	/**
	 * @returns { boolean } 되풀이하면 true.
	 */
	isAnimationLoop() {
		return this.#isLooped;
	}

	//==============================================================================
	// 돌리는 클립의 시각 반환.
	//==============================================================================
	/**
	 * @returns { number } 클립 시각. (초, 되감지 않고 이어진 값, 클립이 없으면 0)
	 */
	getAnimationTime() {
		return this.#currentTime;
	}

	//==============================================================================
	// 애니메이션 샘플링. (현재 노드 포즈에 가중 블렌딩)
	// - 키 사이는 채널의 interpolation 대로다. LINEAR 는 선형(회전은 구면 선형), STEP 은 앞 키의 값, CUBICSPLINE 은 접선을 쓰는 에르미트(회전은 셈한 뒤 정규화)다.
	//==============================================================================
	/**
	 * @param { object } animation 애니메이션 클립. ({ name, duration, channels })
	 * @param { number } time 클립 시간. (초, 클립 길이로 되감는다)
	 * @param { number } blendWeight 지금 포즈에 섞을 가중치. (1 이면 덮어쓴다)
	 * @param { boolean } [isLoop] 되감아 읽을지. (기본 true, false 면 클립의 처음과 끝에서 멈춘다)
	 */
	sampleAnimation(animation, time, blendWeight, isLoop = true) {
		const nodeList = this.getNodeList();
		const loopedTime = animation.duration > 0 ? (isLoop ? time % animation.duration : System.Math.max(0, System.Math.min(animation.duration, time))) : 0;
		for (const channel of animation.channels) {
			const node = nodeList[channel.nodeIndex];
			if (!node) {
				continue;
			}
			const times = channel.times;
			const keyCount = times.length;

			// 키프레임 커서 탐색. (역방향 점프 시 리셋 후 전진)
			if (channel.cursor >= keyCount - 1 || times[channel.cursor] > loopedTime) {
				channel.cursor = 0;
			}
			while (channel.cursor < keyCount - 2 && times[channel.cursor + 1] < loopedTime) {
				channel.cursor += 1;
			}
			let frameIndex = channel.cursor;
			let nextIndex = System.Math.min(frameIndex + 1, keyCount - 1);
			const spanDuration = times[nextIndex] - times[frameIndex];
			let factor = spanDuration > 0 ? System.Math.max(0, System.Math.min(1, (loopedTime - times[frameIndex]) / spanDuration)) : 0;
			if (channel.interpolation === "STEP") {
				// 다음 키의 시각부터는 다음 키, 그 앞은 앞 키의 값 그대로.
				frameIndex = loopedTime >= times[nextIndex] ? nextIndex : frameIndex;
				nextIndex = frameIndex;
				factor = 0;
			}
			if (channel.interpolation === "CUBICSPLINE") {
				this.#applyCubicSplineChannel(channel, node, frameIndex, nextIndex, spanDuration, factor, blendWeight);
				continue;
			}

			if (channel.path === "rotation") {
				const baseOffset = frameIndex * 4;
				const nextOffset = nextIndex * 4;
				const fromRotation = Quaternion.create(channel.values[baseOffset], channel.values[baseOffset + 1], channel.values[baseOffset + 2], channel.values[baseOffset + 3]);
				const toRotation = Quaternion.create(channel.values[nextOffset], channel.values[nextOffset + 1], channel.values[nextOffset + 2], channel.values[nextOffset + 3]);
				const sampledRotation = Quaternion.slerp(fromRotation, toRotation, factor);
				if (blendWeight >= 1) {
					node.currentRotation = sampledRotation;
				}
				else {
					node.currentRotation = Quaternion.slerp(node.currentRotation, sampledRotation, blendWeight);
				}
			}
			else if (channel.path === "translation" || channel.path === "scale") {
				const targetArray = channel.path === "translation" ? node.currentTranslation : node.currentScale;
				const baseOffset = frameIndex * 3;
				const nextOffset = nextIndex * 3;
				for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
					const fromValue = channel.values[baseOffset + componentIndex];
					const toValue = channel.values[nextOffset + componentIndex];
					const sampledValue = fromValue + (toValue - fromValue) * factor;
					targetArray[componentIndex] = targetArray[componentIndex] + (sampledValue - targetArray[componentIndex]) * blendWeight;
				}
			}
			else if (channel.path === "weights") {
				// 모프 가중치. (키마다 타깃 개수만큼의 값, 해당 노드의 드로어블 전부에 적용)
				for (const drawable of this.#drawableList) {
					if (drawable.nodeIndex !== channel.nodeIndex) {
						continue;
					}
					const targetCount = drawable.morphWeights.length;
					const baseOffset = frameIndex * targetCount;
					const nextOffset = nextIndex * targetCount;
					for (let targetIndex = 0; targetIndex < targetCount; ++targetIndex) {
						const fromValue = channel.values[baseOffset + targetIndex];
						const toValue = channel.values[nextOffset + targetIndex];
						const sampledValue = fromValue + (toValue - fromValue) * factor;
						drawable.morphWeights[targetIndex] = drawable.morphWeights[targetIndex] + (sampledValue - drawable.morphWeights[targetIndex]) * blendWeight;
					}
				}
			}
		}
	}

	//==============================================================================
	// CUBICSPLINE 채널 하나를 지금 포즈에 섞기. (키 값이 모자란 채널은 건너뛴다)
	//==============================================================================
	#applyCubicSplineChannel(channel, node, frameIndex, nextIndex, spanDuration, factor, blendWeight) {
		const values = channel.values;
		const keyLimit = (nextIndex + 1) * CUBIC_SPLINE_GROUP_COUNT;
		if (channel.path === "rotation") {
			if (keyLimit * 4 > values.length) {
				return;
			}
			const sampledRotation = Quaternion.create(
				sampleCubicSpline(values, frameIndex, nextIndex, 4, 0, spanDuration, factor),
				sampleCubicSpline(values, frameIndex, nextIndex, 4, 1, spanDuration, factor),
				sampleCubicSpline(values, frameIndex, nextIndex, 4, 2, spanDuration, factor),
				sampleCubicSpline(values, frameIndex, nextIndex, 4, 3, spanDuration, factor)
			).normalize();
			node.currentRotation = blendWeight >= 1 ? sampledRotation : Quaternion.slerp(node.currentRotation, sampledRotation, blendWeight);
		}
		else if (channel.path === "translation" || channel.path === "scale") {
			if (keyLimit * 3 > values.length) {
				return;
			}
			const targetArray = channel.path === "translation" ? node.currentTranslation : node.currentScale;
			for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
				const sampledValue = sampleCubicSpline(values, frameIndex, nextIndex, 3, componentIndex, spanDuration, factor);
				targetArray[componentIndex] = targetArray[componentIndex] + (sampledValue - targetArray[componentIndex]) * blendWeight;
			}
		}
		else if (channel.path === "weights") {
			for (const drawable of this.#drawableList) {
				const targetCount = drawable.morphWeights.length;
				if (drawable.nodeIndex !== channel.nodeIndex || keyLimit * targetCount > values.length) {
					continue;
				}
				for (let targetIndex = 0; targetIndex < targetCount; ++targetIndex) {
					const sampledValue = sampleCubicSpline(values, frameIndex, nextIndex, targetCount, targetIndex, spanDuration, factor);
					drawable.morphWeights[targetIndex] = drawable.morphWeights[targetIndex] + (sampledValue - drawable.morphWeights[targetIndex]) * blendWeight;
				}
			}
		}
	}

	//==============================================================================
	// 갱신. (시간 전진 → 포즈 샘플링 → 월드/조인트 행렬 계산)
	//==============================================================================
	/**
	 * @param { number } deltaTime 지난 프레임에서 흐른 시간. (초, 재생 속도를 곱해 클립 시간을 나아간다)
	 */
	update(deltaTime) {
		// 애니메이션이 없어도 기본 포즈로 월드/조인트 행렬은 계산한다. (정적 모델 지원)
		const currentAnimation = this.#currentAnimation;
		if (currentAnimation) {
			this.#currentTime += deltaTime * this.#timeScale;
			if (!this.#isLooped) {
				this.#currentTime = System.Math.max(0, System.Math.min(currentAnimation.duration, this.#currentTime));
			}
			if (this.#previousAnimation) {
				this.#previousTime += deltaTime * this.#timeScale;
				this.#fadeElapsed += deltaTime;
				if (this.#fadeElapsed >= this.#fadeDuration) {
					this.#previousAnimation = null;
				}
			}
		}

		// 1. 기본 포즈로 리셋.
		const nodeList = this.getNodeList();
		for (const node of nodeList) {
			node.currentTranslation[0] = node.baseTranslation[0];
			node.currentTranslation[1] = node.baseTranslation[1];
			node.currentTranslation[2] = node.baseTranslation[2];
			node.currentScale[0] = node.baseScale[0];
			node.currentScale[1] = node.baseScale[1];
			node.currentScale[2] = node.baseScale[2];
			node.currentRotation = node.baseRotation;
		}

		// 2. 이전/현재 클립 샘플링. (크로스페이드)
		if (currentAnimation) {
			if (this.#previousAnimation) {
				this.sampleAnimation(this.#previousAnimation, this.#previousTime, 1, this.#isPreviousLooped);
				const blendWeight = System.Math.min(this.#fadeElapsed / System.Math.max(this.#fadeDuration, 0.0001), 1);
				this.sampleAnimation(currentAnimation, this.#currentTime, blendWeight, this.#isLooped);
			}
			else {
				this.sampleAnimation(currentAnimation, this.#currentTime, 1, this.#isLooped);
			}
		}
		this.#updateMatrices();
	}

	//==============================================================================
	// 바깥에서 셈한 자세 걸기. (update 대신 부른다, 클립 시간은 흐르지 않고 월드/조인트 행렬까지 계산한다)
	//==============================================================================
	/**
	 * @param { ArrayLike<number> } poseValues 노드마다 열 칸(이동 x y z, 회전 x y z w, 배율 x y z)을 노드 번호 차례로 이은 자세. (부모 기준, 모자란 노드는 기본 포즈, 조인트 회전 오프셋은 이 뒤에 곱한다)
	 * @example <caption>첫 노드를 옆으로 1 옮긴 자세 걸기</caption>
	 * import { SkinnedModel } from "./build/vanilla.js";
	 *
	 * const response = await fetch("examples/ancientmountain/assets/fox.glb");
	 * const arrayBuffer = await response.arrayBuffer();
	 * const glbChunks = SkinnedModel.readGlbChunks(arrayBuffer);
	 * const skinnedModel = SkinnedModel.createWithoutShaderProgram();
	 * skinnedModel.interpretContent(glbChunks.json, glbChunks.binaryBuffer);
	 * const poseValues = [];
	 * for (const node of skinnedModel.getNodeList()) {
	 * 	const rotation = node.baseRotation;
	 * 	poseValues.push(...node.baseTranslation, rotation.x, rotation.y, rotation.z, rotation.w, ...node.baseScale);
	 * }
	 * poseValues[0] += 1;
	 * skinnedModel.applyPose(poseValues);
	 * console.log(skinnedModel.getNodeList()[0].worldMatrix.getElements()[12]);
	 */
	applyPose(poseValues) {
		const nodeList = this.getNodeList();
		for (let nodeIndex = 0; nodeIndex < nodeList.length; ++nodeIndex) {
			const node = nodeList[nodeIndex];
			const offset = nodeIndex * 10;
			const hasPose = offset + 10 <= poseValues.length;
			for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
				node.currentTranslation[componentIndex] = hasPose ? poseValues[offset + componentIndex] : node.baseTranslation[componentIndex];
				node.currentScale[componentIndex] = hasPose ? poseValues[offset + 7 + componentIndex] : node.baseScale[componentIndex];
			}
			node.currentRotation = hasPose ? Quaternion.create(poseValues[offset + 3], poseValues[offset + 4], poseValues[offset + 5], poseValues[offset + 6]) : node.baseRotation;
		}
		this.#updateMatrices();
	}

	//==============================================================================
	// 지금 노드 포즈로 행렬 갱신. (조인트 회전 오프셋 → 월드 행렬 → 조인트 행렬 → 모프 타깃 업로드 → 경계 구)
	//==============================================================================
	#updateMatrices() {
		const nodeList = this.getNodeList();

		// 3. 조인트 회전 오프셋. (절차 포즈 가공)
		for (const [nodeIndex, offsetRotation] of this.#jointRotationOffsets) {
			const node = nodeList[nodeIndex];
			if (node) {
				node.currentRotation = node.currentRotation.multiply(offsetRotation);
			}
		}

		// 4. 월드 행렬 계산. (루트부터 명시적 스택 순회)
		const traversalStack = [];
		for (const rootIndex of this.getRootNodeIndices()) {
			traversalStack.push({ nodeIndex: rootIndex, parentIndex: -1 });
		}
		while (traversalStack.length > 0) {
			const entry = traversalStack.pop();
			const node = nodeList[entry.nodeIndex];
			const localMatrix = Matrix4.createTranslation(node.currentTranslation[0], node.currentTranslation[1], node.currentTranslation[2]);
			const rotationMatrix = Matrix4.createRotationFromQuaternion(node.currentRotation);
			localMatrix.multiply(rotationMatrix);
			localMatrix.scale(node.currentScale[0], node.currentScale[1], node.currentScale[2]);
			if (entry.parentIndex >= 0) {
				const parentNode = nodeList[entry.parentIndex];
				const worldMatrix = parentNode.worldMatrix.clone();
				worldMatrix.multiply(localMatrix);
				node.worldMatrix = worldMatrix;
			}
			else {
				node.worldMatrix = localMatrix;
			}
			for (const childIndex of node.childIndices) {
				traversalStack.push({ nodeIndex: childIndex, parentIndex: entry.nodeIndex });
			}
		}

		// 5. 조인트 행렬. (월드 x 역바인드, 본이 없는 조인트는 단위 행렬)
		for (const skin of this.getSkinList()) {
			for (let jointIndex = 0; jointIndex < skin.jointNodeIndices.length; ++jointIndex) {
				const jointNode = nodeList[skin.jointNodeIndices[jointIndex]];
				if (!jointNode) {
					skin.jointMatrixArray.set(Matrix4.createIdentity().getElements(), jointIndex * 16);
					continue;
				}
				const jointMatrix = jointNode.worldMatrix.clone();
				jointMatrix.multiply(skin.inverseBindMatrices[jointIndex]);
				const jointElements = jointMatrix.getElements();
				skin.jointMatrixArray.set(jointElements, jointIndex * 16);
			}
		}

		// 6. 모프 타깃 업로드. (추가/변경된 드로어블만)
		for (const drawable of this.#drawableList) {
			if (drawable.isMorphDirty) {
				this.uploadMorphTargets(drawable);
			}
		}

		// 7. 지금 자세의 경계 구. (드로어블마다, 모형 전체)
		if (this.#drawableList.length > 0) {
			for (const drawable of this.#drawableList) {
				writePoseBounds(drawable.mesh, drawable.jointBounds, this.#skinList[drawable.skinIndex].jointMatrixArray, drawable.morphReach);
			}
			writeModelBounds(this.#modelBounds, this.#drawableList);
		}
	}

	//==============================================================================
	// 조인트 회전 오프셋 설정. (이름 부분 일치 노드에 로컬 회전 누적)
	//==============================================================================
	/**
	 * @param { string } jointNamePart 노드 이름에 든 글. (든 노드 모두)
	 * @param { Quaternion } offsetRotation 애니메이션 포즈 뒤에 로컬 회전으로 곱할 쿼터니언.
	 * @example <caption>애니메이션 위에서 머리를 돌리기</caption>
	 * import { SkinnedModel, Quaternion } from "./build/vanilla.js";
	 *
	 * const response = await fetch("examples/ancientmountain/assets/fox.glb");
	 * const arrayBuffer = await response.arrayBuffer();
	 * const glbChunks = SkinnedModel.readGlbChunks(arrayBuffer);
	 * const skinnedModel = SkinnedModel.createWithoutShaderProgram();
	 * skinnedModel.interpretContent(glbChunks.json, glbChunks.binaryBuffer);
	 * const headTurn = Quaternion.createFromEuler(0, 0.6, 0);
	 * skinnedModel.setJointRotationOffset("b_Head", headTurn);
	 * skinnedModel.update(1 / 60);
	 * skinnedModel.clearJointRotationOffsets();
	 */
	setJointRotationOffset(jointNamePart, offsetRotation) {
		const nodeList = this.getNodeList();
		for (let nodeIndex = 0; nodeIndex < nodeList.length; ++nodeIndex) {
			if (nodeList[nodeIndex].name.includes(jointNamePart)) {
				this.#jointRotationOffsets.set(nodeIndex, offsetRotation);
			}
		}
	}

	//==============================================================================
	// 조인트 회전 오프셋 전체 해제.
	//==============================================================================
	clearJointRotationOffsets() {
		this.#jointRotationOffsets.clear();
	}

	//==============================================================================
	// 애니메이션 이름 목록 반환.
	//==============================================================================
	/**
	 * @returns { string[] } 클립 이름 목록. (클립 차례)
	 */
	getAnimationNameList() {
		const nameList = this.#animationList.map((animation) => animation.name);
		return nameList;
	}

	//==============================================================================
	// 재생 속도 설정.
	//==============================================================================
	/**
	 * @param { number } timeScale 재생 속도 배율. (기본 1, 크로스페이드 시간에는 곱하지 않는다)
	 */
	setTimeScale(timeScale) {
		this.#timeScale = timeScale;
	}

	//==============================================================================
	// 렌더링 컨텍스트 반환.
	//==============================================================================
	/**
	 * @returns { WebGL2RenderingContext | null } 렌더링 컨텍스트. (컨텍스트 없이 지었으면 null)
	 */
	getWebGL2RenderingContext() {
		return this.#webGL2RenderingContext;
	}

	//==============================================================================
	// 셰이더 프로그램 반환.
	//==============================================================================
	/**
	 * @returns { ShaderProgram | null } 빌린 셰이더 프로그램. (렌더러 없이 읽었거나 셰이더 없이 지었으면 null, 렌더러가 먼저 올린 자산을 나눠 쓰면 그 렌더러의 것)
	 */
	getShaderProgram() {
		return this.#shaderProgram;
	}

	//==============================================================================
	// 노드 목록 반환.
	//==============================================================================
	/**
	 * @returns { object[] } 노드 목록. (이름, 자식 번호, 기본과 지금의 이동, 회전, 배율, 월드 행렬)
	 */
	getNodeList() {
		return this.#nodeList;
	}

	//==============================================================================
	// 루트 노드 인덱스 목록 반환.
	//==============================================================================
	/**
	 * @returns { number[] } 장면 루트 노드 번호 목록.
	 */
	getRootNodeIndices() {
		return this.#rootNodeIndices;
	}

	//==============================================================================
	// 스킨 목록 반환.
	//==============================================================================
	/**
	 * @returns { object[] } 스킨 목록. (조인트 노드 번호, 역바인드 행렬, 조인트 행렬 배열)
	 */
	getSkinList() {
		return this.#skinList;
	}

	//==============================================================================
	// 드로어블 목록 반환.
	//==============================================================================
	/**
	 * @returns { object[] } 드로어블 목록. (버텍스 어레이, 인덱스, 머티리얼, 스킨 번호, 모프 상태, vertexArray 는 엔진 표준 꼭짓점 꼴 ATTRIBUTE_LOCATIONS_3D 이고 다른 꼴의 프로그램은 readDrawableVertexArray 로 묶는다)
	 */
	getDrawableList() {
		return this.#drawableList;
	}

	//==============================================================================
	// 드로어블의 공통 길 모형 반환. (ToonRenderer.drawMesh, DrawQueue3D.addMesh, LodGroup.setBoundsFromMesh 에 넘기는 모형, 유니티 SkinnedMeshRenderer.sharedMesh 자리)
	// - 꼭짓점과 번호 버퍼는 이 모델의 것을 그대로 쓴다. 관절 행렬은 그리기 꼴의 jointMatrices 로 넘긴다. (getSkinList()[드로어블의 skinIndex].jointMatrixArray)
	//   모프 가중치는 setMorphWeight 로 정한 것이 바로 걸리고, 경계 구는 update 나 applyPose 가 지금 자세로 바꾼다.
	// - 이 모델의 것이라 ToonRenderer.deleteMesh 로 지우지 않는다. 인스턴스 여럿으로 묶어 그리지(drawMeshInstanced, addMeshInstanceBuffer) 못한다.
	// - 모형 전체를 그릴 때는 addSkinnedModel 이나 drawSkinnedModel 이 이것을 드로어블마다 부른다.
	//==============================================================================
	/**
	 * @param { number } drawableIndex 드로어블 번호. (없으면 오류를 던진다)
	 * @returns { object } 공통 길의 모형. (ToonRenderer.createMesh 의 결과와 같은 꼴, 부를 때마다 같은 객체)
	 * @example <caption>드로어블 하나만 자기 재질로 줄에 담기</caption>
	 * import { SkinnedModel, ToonRenderer, DrawQueue3D, UnlitMaterial, Matrix4, Vector3 } from "./build/vanilla.js";
	 *
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const skinnedModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb");
	 * skinnedModel.update(0);
	 * const drawable = skinnedModel.getDrawableList()[0];
	 * const jointMatrices = skinnedModel.getSkinList()[drawable.skinIndex].jointMatrixArray;
	 * const queue = new DrawQueue3D();
	 * queue.addMesh(skinnedModel.getDrawableMesh(0), Matrix4.createIdentity(), { material: new UnlitMaterial({ baseColorFactor: [1, 0.5, 0.2] }), jointMatrices: jointMatrices });
	 * queue.drawWithMatrices(renderer, Matrix4.createLookAt(Vector3.create(0, 60, 250), Vector3.create(0, 40, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.9, 1, 1, 1000));
	 * if (renderer.getFrameStatistics().drawnObjectCount !== 1) {
	 * 	throw new Error("nothing drawn");
	 * }
	 */
	getDrawableMesh(drawableIndex) {
		const drawable = this.#drawableList[drawableIndex];
		if (!drawable) {
			throw new Error(`SkinnedModel: drawable ${drawableIndex} not found.`);
		}
		return drawable.mesh;
	}

	//==============================================================================
	// 지금 자세의 모형 전체 경계 구 반환. (모형 좌표, update 나 applyPose 가 바꾼다)
	// - 관절마다 그 관절을 따르는 꼭짓점의 구를 관절 행렬로 옮겨 두른 것이라 스킨 꼭짓점이 모두 안에 든다. 모프는 가중치 1 까지 옮길 수 있는 길이만큼 넓힌다.
	// - LodGroup.setReferencePoint 와 setSize, ShadowMap.fitCharacterLightMatrix 에 넘길 때는 모형 행렬로 옮긴다.
	//==============================================================================
	/**
	 * @returns { { center: number[], radius: number } } 가운데 [x, y, z] 와 반지름. (올리기 전이나 자세를 셈하기 전이면 모두 0, 부를 때마다 새 객체)
	 * @example <caption>자세가 바뀐 모형을 캐릭터 그림자 칸에 맞추기</caption>
	 * import { SkinnedModel, ShadowMap, Vector3 } from "./build/vanilla.js";
	 *
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const skinnedModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb");
	 * skinnedModel.playAnimation("Run", 0);
	 * skinnedModel.update(0.3);
	 * const boundingSphere = skinnedModel.getBoundingSphere();
	 * const shadowMap = new ShadowMap(webGL2RenderingContext, 512);
	 * shadowMap.setCharacterShadowEnabled(true);
	 * shadowMap.fitCharacterLightMatrix([boundingSphere], Vector3.create(-0.4, -1, -0.3));
	 * if (!(boundingSphere.radius > 50)) {
	 * 	throw new Error("unexpected radius " + boundingSphere.radius);
	 * }
	 */
	getBoundingSphere() {
		return { center: this.#modelBounds.boundingCenter.slice(), radius: this.#modelBounds.boundingRadius };
	}

	//==============================================================================
	// 애니메이션 클립 목록 반환.
	//==============================================================================
	/**
	 * @returns { object[] } 애니메이션 클립 목록. ({ name, duration, channels }, 채널은 { nodeIndex, path, times, values, interpolation, cursor }, interpolation 은 glTF 의 "LINEAR", "STEP", "CUBICSPLINE" 이고 CUBICSPLINE 의 values 는 키마다 들어오는 접선, 값, 나가는 접선)
	 */
	getAnimationList() {
		return this.#animationList;
	}

	//==============================================================================
	// 파괴. (이 인스턴스 것을 지우고 자산을 놓는다, 마지막 인스턴스면 자산이 버퍼, 버텍스 어레이, 모프 텍스처, 머티리얼 원형을 지운다)
	// - 이 인스턴스 것: 와이어프레임 버퍼, addMorphTarget 으로 갈라진 모프 텍스처, getMaterial 로 갈라진 머티리얼.
	// - setMaterial 로 바깥에서 넣은 머티리얼은 지우지 않는다. 자산의 머티리얼 원형을 다른 모델에 넣어 썼다면 자산이 지워질 때 함께 지워진다.
	//==============================================================================
	destroy() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		if (webGL2RenderingContext) {
			for (const drawable of this.#drawableList) {
				if (drawable.wireframeIndexBuffer) {
					webGL2RenderingContext.deleteBuffer(drawable.wireframeIndexBuffer);
				}
				if (drawable.morphTexture && !drawable.isMorphTextureShared) {
					webGL2RenderingContext.deleteTexture(drawable.morphTexture);
					webGL2RenderingContext.deleteTexture(drawable.outlineMorphTexture);
				}
			}
			for (const material of this.#instanceMaterialList) {
				material.destroy();
			}
		}
		this.#drawableList = [];
		this.#instanceMaterialList = [];
		const skinnedModelAsset = this.#asset;
		this.#asset = null;
		if (skinnedModelAsset) {
			skinnedModelAsset.release();
		}
	}
}
