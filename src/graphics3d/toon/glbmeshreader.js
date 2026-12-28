//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { checkAccessorByteSize, checkGltfModel, checkIndexRange } from "../modelfilecheck.js";
import { Matrix4 } from "../../base/matrix4.js";
import { CUBIC_SPLINE_GROUP_COUNT, sampleCubicSpline } from "../cubicspline.js";
import { MeshBuilder } from "./meshbuilder.js";
import { decodeStraightImage } from "../../core/graphic/browsergraphiclimit.js";
import { ColorSpace, readColorSpace, readEngineColorSpace } from "../../core/graphic/colorspace.js";
import { readMatrixDeterminant } from "../renderer3d.js";
import { readGltfSurfaceDescription, resolveSurfaceDescription } from "../surfacedescription.js";
import { ToonBlendMode } from "./toonmaterial.js";
import { createMtoonDrawOptions, isMtoonOutlined, readMtoonDescription, readMtoonMaterials } from "./mtoonmaterial.js";

/**
 * @example <caption>GLB 모형을 읽어 움직임 자세로 그리기</caption>
 * import { ToonRenderer, readGlbArrays, writeSkinPose, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const arrayBuffer = await (await fetch("examples/ancientmountain/assets/fox.glb")).arrayBuffer();
 * const arrays = readGlbArrays(arrayBuffer, { width: 1.5, addedParts: ["fox"] });
 * const mesh = renderer.createMesh(arrays);
 * const skeleton = arrays.skeleton;
 * const jointMatrices = skeleton !== null ? new Float32Array(skeleton.joints.length * 16) : null;
 * if (skeleton !== null) {
 * 	writeSkinPose(skeleton, "Survey", 0.5, jointMatrices);
 * }
 * const camera = new Camera3D();
 * camera.setPerspective(0.8, 0.1, 100);
 * camera.lookAt(Vector3.create(0, 1, 3), Vector3.create(0, 0.4, 0), Vector3.create(0, 1, 0));
 * renderer.beginFrameWithCamera(camera);
 * renderer.drawMesh(mesh, Matrix4.createScale(0.01, 0.01, 0.01), { jointMatrices: jointMatrices });
 * renderer.endFrame();
 */


//==============================================================================
// 점토 모형(GLB) 읽기와 뼈대 자세. (툰 3D 의 MeshBuilder 꼭짓점 배열로, 한 게임에서 왔다)
//
// 재질 색으로 칠하는 모형을 읽는다. 텍스처 좌표와 재질 텍스처가 있으면 그것도 읽는다.
//   - 부품 하나가 노드 하나이고, 노드의 메시는 색마다 프리미티브 하나이다. 꼭짓점은 위치와 노멀, 뼈대가 있으면 본 번호와 무게이다.
//     노멀이 없는 프리미티브는 glTF 2.0 명세대로 평평한 노멀(삼각형마다 하나)로 읽는다. 꼭짓점을 삼각형마다 따로 풀어 면 노멀을 준다. (새로 짓는 바깥선 껍데기도 같다)
//   - 재질의 baseColorFactor 는 선형 색이라 sRGB 로 바꿔 담고(감마 색 공간은 pow 1 / 2.2, 선형 색 공간은 sRGB 표준 곡선, 셰이더가 푸는 곡선의 역), emissiveFactor 가 있으면 빛남으로 담는다. (emissiveTexture 가 있으면 빛남은 재질 범위로만 넘긴다)
//   - TEXCOORD_0 이 있으면 uvData 로, TEXCOORD_1 이 있으면 uv1Data(2 번 UV, 천사 고리)로 담는다. 프리미티브마다 재질 범위(materialRanges)를 담는다.
//     { name 재질 이름, materialIndex, nodeName, indexStart, indexCount, extras 재질 extras, alphaMode, alphaCutoff, baseColorFactor 선형, emissiveFactor 선형, baseColorImage, emissiveImage (images 차례, 없으면 -1), hasUv }
//     readOptions.isMaterialFollowed 를 켜면 칸마다 drawOptions 도 담는다. glTF 재질의 doubleSided, alphaMode, alphaCutoff, 바탕색의 알파를 스킨 모형의 재질과 같은 뜻으로 푼 그리기 꼴이라 그대로 drawMesh 나 DrawQueue3D.addMesh 에 넘긴다.
//     readOptions.isMtoonFollowed 를 켜면 VRM 의 툰 재질(MToon)도 그 drawOptions 로 옮기고 서술을 mtoon 으로 담는다. (mtoonmaterial.js, 텍스처와 빛 묶음은 MtoonMaterialSet 이 짓는다)
//     부품 안에서 칸을 갈라 칠할 때(강조색 칸, 표시판) 재질 이름이나 extras 로 고르고 ToonRenderer.drawMesh 의 indexStart, indexCount 로 그 칸만 그린다.
//   - 그림은 readGlbImages 로 읽고 decodeGlbImage 로 풀어 ToonRenderer.createTexture 에 넘긴다.
//   - 재질 extras 의 outline 은 바깥선 껍데기(뒷면만 그림), basic 은 빛을 받지 않는 부품이다.
//     outlineOptions 를 주면 그 껍데기는 담지 않고, ".outline" 짝이 있는 노드의 몸으로 점마다 같은 굵기의 껍데기를 새로 짓는다. (MeshBuilder.addTriangleShell)
//     outlineOptions.outlineWidthFromVertexColor 가 참이면 새로 짓는 껍데기의 굵기에 꼭짓점마다 COLOR_0 의 알파를 곱한다. (lilToon 의 RGBA -> Normal & Width 의 A, 길티기어 Xrd 와 붕괴3rd 의 꼭짓점 색 바깥선, 셰이더 비용 0)
//     새로 짓는 껍데기는 점마다 그 프리미티브의 재질 색(몸과 같은 sRGB)과 TEXCOORD_0 을 담는다. (툰 렌더러의 outlineBaseColorBlend, outlineWidthTexture, outlineColorTexture)
//     outlineOptions.outlineDepthFromVertexColor ("r", "g", "b", ToonVertexColorChannel) 를 주면 점마다 COLOR_0 의 그 채널 x outlineDepthScale (기본 1) 을 깊이 밀기로 담는다. (툰 렌더러의 outlineVertexDepthScale)
//   - 뼈대(skin)가 있으면 본 노드와 그 거꾸로 묶는 행렬, 움직임(animations)과 그 extras(치기의 hitAt, 한 번만 트는 loop "once" 등)를 함께 읽는다. 자세는 writeSkinPose 가 셈한다.
//   - 모프 타깃(primitive.targets 의 POSITION, NORMAL 델타, 희소 접근자 포함)과 이름(mesh.extras.targetNames), 기본 가중치(node.weights, 없으면 mesh.weights)를 읽어 몸과 바깥선 껍데기에 담는다. (MeshBuilder.addMorphTargets, addOutlineMorphTargets)
//     이름이 같은 타깃은 여러 메시에 걸쳐 한 타깃으로 모인다. 이름이 없으면 target 차례(target0 같은)다. 그릴 때 ToonRenderer 그리기 꼴의 morphWeights 로 건다.
//   - 부품을 따로 숨기거나 칠하는 모형(무더기의 결정 여럿처럼)은 readGlbNodeArrays 로 노드마다 따로 읽는다.
//     노드 extras(문과 다리가 도는 자리 pivot 등)는 그 부품의 extras 로 함께 담는다.
//   - 한 덩이로 읽은 뼈대 모형(탈것 같은)의 노드 extras 와 부품의 자리, 따르는 본은 readGlbNodeInfos 로 따로 읽는다.
//   - 꼭짓점 속성을 정수로 담은 GLB(KHR_mesh_quantization)도 읽는다. 정규화 정수는 glTF 명세의 공식으로 나누고, 텍스처 좌표는 재질 텍스처의 KHR_texture_transform 을 구워 넣는다.
//     이름 없는 메시 노드는 이름 있는 부모 노드의 부품에 든다. (양자화 도구가 되풀이 변환을 맡기는 잎 노드) extensionsRequired 에 읽지 못하는 확장(meshopt 압축 등)이 있으면 오류를 던진다.
// 엔진의 GLB 읽기는 엔진의 PBR 모형(SkinnedModel) 안에 묶여 있어, 툰 그리기에 쓸 꼭짓점 배열만 여기서 뽑는다.
//==============================================================================


//==============================================================================
// GLB 꼭짓점 색(COLOR_0)의 채널 하나. (readGlbArrays, readGlbNodeArrays 의 outlineOptions.outlineDepthFromVertexColor)
// - 새로 짓는 바깥선 껍데기의 점마다 깊이 밀기를 COLOR_0 의 그 채널 x outlineDepthScale 로 담는다. (CEDEC 2024 의 꼭짓점 깊이 밀기, 툰 렌더러의 outlineVertexDepthScale)
//   https://game.watch.impress.co.jp/docs/kikaku/1617901.html "アウトライン用の頂点を奥にずらすことで、一番外側の輪郭だけが残って見える"
//==============================================================================
/**
 * @enum { string }
 * @example <caption>꼭짓점 색 R 을 바깥선 깊이 밀기로 읽기</caption>
 * import { ToonRenderer, ToonVertexColorChannel, readGlbArrays, Matrix4, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const arrayBuffer = await (await fetch("examples/ancientmountain/assets/fox.glb")).arrayBuffer();
 * const arrays = readGlbArrays(arrayBuffer, { width: 0.6, addedParts: ["fox"], outlineDepthFromVertexColor: ToonVertexColorChannel.r, outlineDepthScale: 2 }, renderer.getColorSpace());
 * const mesh = renderer.createMesh(arrays);
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 60, 160), Vector3.create(0, 30, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 1, 1000));
 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { outlineVertexDepthScale: 1 });
 * renderer.endFrame();
 */
export const ToonVertexColorChannel = System.Object.freeze({
	r: "r", // 빨강.
	g: "g", // 초록.
	b: "b", // 파랑.
});
const VERTEX_COLOR_CHANNEL_INDEX_TABLE = System.Object.freeze({ r: 0, g: 1, b: 2 }); // 채널 이름마다 COLOR_0 의 성분 자리.

//==============================================================================
// GLB 꼭짓점 색(COLOR_0)의 쓰임. (readGlbArrays, readGlbNodeArrays 의 readOptions.vertexColorUsage)
// - color (기본) 는 glTF 의 꼭짓점 색 그대로의 뜻이다. 엔진은 몸 색을 재질의 baseColorFactor 로 담고 COLOR_0 을 무늬 칸에 넣지 않는다. (지금까지와 같은 배열)
// - detail 은 COLOR_0 의 RGBA 를 꼭짓점 무늬 칸(vertexDetail 의 x, y, z, w)에 담는다. 몸 색은 COLOR_0 을 곱하지 않은 재질 색이다. (꼭짓점 색을 그늘 손질 값으로 쓰는 툰 모형)
//   툰 렌더러의 vertexShadeOffsetChannel, vertexDiffuseChannel 이 그 채널을 읽는다. RGB 뿐인 COLOR_0 은 A 가 1, COLOR_0 이 없으면 glTF 의 기본값대로 모두 1 이다.
//   길티기어 Xrd (GDC 2015, https://gdcvault.com/play/1022031/) 19 쪽 "We used a channel from the Vertex Colors as an offset on the Threshold."
//   붕괴3rd (https://docswell.com/s/UnityJapan/KWLQP5-unite-tokyo-20183rd) 26 쪽 "Vertex color Mask control diffuse intensity"
//   무늬 칸을 쓰는 셰이더 조각(머티리얼)으로 그릴 모형에는 detail 을 고르지 않는다. (같은 칸을 두 뜻으로 읽는다)
// - baseColor 는 COLOR_0 의 RGB 를 재질의 baseColorFactor 에 곱해 꼭짓점 몸 색으로 담는다. (glTF 2.0 명세 3.9.2 의 뜻, 꼭짓점 색은 바탕색에 곱하는 선형 값, https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#metallic-roughness-material)
//   선형 값끼리 곱한 뒤 색 공간 곡선으로 담는다. A 는 쓰지 않는다. COLOR_0 이 없는 프리미티브는 color 와 같은 배열이다. (구워 둔 꼭짓점 그늘, 꼭짓점 그라데이션)
//   빛남 세기는 몸 색에 곱하는 값이라 꼭짓점 색이 어두운 자리는 빛남도 같은 비율로 어두워진다.
//==============================================================================
/**
 * @readonly
 * @enum { string }
 * @example <caption>꼭짓점 색을 무늬 칸으로 읽어 R 로 그늘 문턱, G 로 해 확산 세기를 손질하기</caption>
 * import { ToonRenderer, ToonVertexColorUsage, ToonVertexDetailChannel, readGlbArrays, Matrix4, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const arrayBuffer = await (await fetch("examples/ancientmountain/assets/fox.glb")).arrayBuffer();
 * const mesh = renderer.createMesh(readGlbArrays(arrayBuffer, null, renderer.getColorSpace(), { vertexColorUsage: ToonVertexColorUsage.detail }));
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 60, 160), Vector3.create(0, 30, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 1, 1000));
 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { vertexShadeOffsetChannel: ToonVertexDetailChannel.x, vertexDiffuseChannel: ToonVertexDetailChannel.y });
 * renderer.endFrame();
 */
export const ToonVertexColorUsage = System.Object.freeze({
	color: "color", // glTF 의 꼭짓점 색 그대로. (무늬 칸에 넣지 않음, 기본)
	detail: "detail", // COLOR_0 의 RGBA 를 꼭짓점 무늬 칸에.
	baseColor: "baseColor", // COLOR_0 의 RGB 를 baseColorFactor 에 곱해 꼭짓점 몸 색으로.
});

// GLB 의 머리와 덩어리 종류.
const GLB_MAGIC = 0x46546c67;
const CHUNK_TYPE_JSON = 0x4e4f534a;
const CHUNK_TYPE_BINARY = 0x004e4942;
// 접근자의 수 종류와 개수.
const COMPONENT_ARRAYS = System.Object.freeze({
	5120: System.Int8Array,
	5121: System.Uint8Array,
	5122: System.Int16Array,
	5123: System.Uint16Array,
	5125: System.Uint32Array,
	5126: System.Float32Array,
});
// 실수 접근자의 수 종류.
const FLOAT_COMPONENT_TYPE = 5126;
// 정규화 정수(normalized 접근자)를 실수로 바꿀 때 나눌 수. (glTF 명세의 공식, 부호 있는 것은 max(c / 127, -1) 처럼 -1 아래를 자름)
const NORMALIZED_DIVISORS = System.Object.freeze({
	5120: 127,
	5121: 255,
	5122: 32767,
	5123: 65535,
});
// 읽을 줄 아는 glTF 확장. (extensionsRequired 에 이 밖의 것이 있으면 읽지 않고 오류를 던진다)
//   - KHR_mesh_quantization: 꼭짓점 속성을 정수로 담은 것. (위치는 노드 변환이나 inverseBindMatrices 가, 텍스처 좌표는 KHR_texture_transform 이 되풀이를 맡는다)
//   - KHR_texture_transform: 텍스처 좌표의 offset, rotation, scale. (재질 텍스처의 것을 읽을 때 텍스처 좌표에 구워 넣는다)
const SUPPORTED_EXTENSIONS = System.Object.freeze(["KHR_mesh_quantization", "KHR_texture_transform"]);
// 아직 읽지 못하는 필수 압축 확장의 오류 글.
const UNSUPPORTED_EXTENSION_MESSAGES = System.Object.freeze({
	EXT_meshopt_compression: "GLB 의 필수 확장 EXT_meshopt_compression(meshopt 압축)은 아직 읽지 못합니다. (압축 없이 양자화만 한 KHR_mesh_quantization 은 읽는다)",
	KHR_draco_mesh_compression: "GLB 의 필수 확장 KHR_draco_mesh_compression(Draco 압축)은 읽지 못합니다. (압축 없이 양자화만 한 KHR_mesh_quantization 은 읽는다)",
});
const TYPE_COMPONENT_COUNTS = System.Object.freeze({
	SCALAR: 1,
	VEC2: 2,
	VEC3: 3,
	VEC4: 4,
	MAT4: 16,
});
// 삼각형 프리미티브. (glTF 의 mode 4, 없으면 4)
const TRIANGLES_MODE = 4;
// 바깥선 껍데기 노드의 이름 끝. (readGlbNodeArrays 가 앞 이름의 노드에 함께 담음)
const OUTLINE_NODE_SUFFIX = ".outline";
const DISCARD_ALL_ALPHA_CUTOFF = 2; // 모두 버리는 알파 문턱. (불투명도는 1 을 넘지 않는다)
// 한 번만 트는 움직임의 extras.loop. (끝 시각에 묶어 끝 자세를 둠)
const LOOP_ONCE = "once";


//==============================================================================
// 뼈 변형 벡터를 비중만큼 섞기. (비중 1 이상이면 뒤 값 그대로, 뼈마다 부르는 곳에서 함수를 새로 만들지 않으려고 바깥에 둔다)
//==============================================================================
/**
 * @param { number[] } before - 원래 값.
 * @param { number[] } after - 바뀐 값.
 * @param { number } weight - 0 에서 1 사이 비중.
 * @returns { number[] } 섞은 값.
 */
function mixBoneVector(before, after, weight) {
	if (weight >= 1) {
		return System.Array.from(after);
	}
	return before.map((value, componentIndex) => {
		return value + (after[componentIndex] - value) * weight;
	});
}

//==============================================================================
// 접근자 하나 읽기. (촘촘한 것과 byteStride 로 띄운 것, 바이너리 덩어리 밖을 읽으면 오류, bufferView 가 없으면 glTF 명세대로 0 으로 채움, 희소(sparse) 값은 그 위에 덮음)
//==============================================================================
/**
 * @param { object } json - glTF 의 JSON 덩어리.
 * @param { ArrayBuffer } binaryBuffer - GLB 의 바이너리 덩어리.
 * @param { number } accessorIndex - 접근자 차례.
 * @returns { ArrayLike<number> } 접근자의 수. (촘촘히 이은 형식 배열)
 */
function readAccessor(json, binaryBuffer, accessorIndex) {
	const accessor = json.accessors[accessorIndex];
	const componentCount = TYPE_COMPONENT_COUNTS[accessor.type];
	const ArrayConstructor = COMPONENT_ARRAYS[accessor.componentType];
	checkAccessorByteSize(accessor.count, componentCount * ArrayConstructor.BYTES_PER_ELEMENT, binaryBuffer.byteLength);
	if (accessor.bufferView === undefined) {
		return applySparseAccessor(json, binaryBuffer, accessor, new ArrayConstructor(accessor.count * componentCount));
	}
	const bufferView = json.bufferViews[accessor.bufferView];
	if ((bufferView.buffer || 0) !== 0) {
		throw new System.Error(`GLB 의 바깥 버퍼(buffers[${bufferView.buffer}])는 읽지 못합니다. (바이너리 덩어리 buffers[0] 만 읽는다, EXT_meshopt_compression 의 fallback 버퍼도 여기 든다)`);
	}
	const elementOffset = (bufferView.byteOffset || 0) + (accessor.byteOffset || 0);
	const tightByteSize = componentCount * ArrayConstructor.BYTES_PER_ELEMENT;
	const byteStride = bufferView.byteStride || 0;
	const stride = byteStride === 0 ? tightByteSize : byteStride;
	if (accessor.count > 0) {
		const endOffset = elementOffset + (accessor.count - 1) * stride + tightByteSize;
		if (endOffset > binaryBuffer.byteLength) {
			throw new System.Error(`GLB 접근자 ${accessorIndex} 가 바이너리 덩어리 밖을 읽습니다. (바이트 ${elementOffset} ~ ${endOffset}, 바이너리 덩어리 ${binaryBuffer.byteLength} 바이트)`);
		}
	}
	if (byteStride === 0 || byteStride === tightByteSize) {
		return applySparseAccessor(json, binaryBuffer, accessor, new ArrayConstructor(binaryBuffer.slice(elementOffset, elementOffset + accessor.count * tightByteSize)));
	}
	const result = new ArrayConstructor(accessor.count * componentCount);
	for (let elementIndex = 0; elementIndex < accessor.count; ++elementIndex) {
		const source = new ArrayConstructor(binaryBuffer.slice(elementOffset + elementIndex * byteStride, elementOffset + elementIndex * byteStride + tightByteSize));
		result.set(source, elementIndex * componentCount);
	}
	return applySparseAccessor(json, binaryBuffer, accessor, result);
}

//==============================================================================
// 희소(sparse) 접근자의 값 덮기. (glTF 2.0 명세 accessor.sparse, 번호 목록의 요소만 값으로 바꾼다, 모프 타깃 델타에 흔히 쓰인다, 엔진 SkinnedModel 의 readAccessorArray 와 같은 셈)
//==============================================================================
/**
 * @param { object } json - glTF 의 JSON 덩어리.
 * @param { ArrayBuffer } binaryBuffer - GLB 의 바이너리 덩어리.
 * @param { object } accessor - glTF 접근자.
 * @param { ArrayLike<number> } values - 바탕 값. (bufferView 의 값이나 0, 그 자리에서 고친다)
 * @returns { ArrayLike<number> } 덮은 값. (values 그대로, 희소가 없으면 손대지 않는다)
 */
function applySparseAccessor(json, binaryBuffer, accessor, values) {
	const sparse = accessor.sparse;
	if (sparse === undefined || sparse === null || !(sparse.count > 0)) {
		return values;
	}
	const componentCount = TYPE_COMPONENT_COUNTS[accessor.type];
	const ValueArrayConstructor = COMPONENT_ARRAYS[accessor.componentType];
	const IndexArrayConstructor = COMPONENT_ARRAYS[sparse.indices.componentType];
	const readView = (bufferViewIndex, byteOffset, byteLength) => {
		const bufferView = json.bufferViews[bufferViewIndex];
		if ((bufferView.buffer || 0) !== 0) {
			throw new System.Error(`GLB 의 바깥 버퍼(buffers[${bufferView.buffer}])는 읽지 못합니다. (희소 접근자)`);
		}
		const start = (bufferView.byteOffset || 0) + (byteOffset || 0);
		if (start + byteLength > binaryBuffer.byteLength) {
			throw new System.Error(`GLB 희소 접근자가 바이너리 덩어리 밖을 읽습니다. (바이트 ${start} ~ ${start + byteLength}, 바이너리 덩어리 ${binaryBuffer.byteLength} 바이트)`);
		}
		return binaryBuffer.slice(start, start + byteLength);
	};
	const sparseIndices = new IndexArrayConstructor(readView(sparse.indices.bufferView, sparse.indices.byteOffset, sparse.count * IndexArrayConstructor.BYTES_PER_ELEMENT));
	const sparseValues = new ValueArrayConstructor(readView(sparse.values.bufferView, sparse.values.byteOffset, sparse.count * componentCount * ValueArrayConstructor.BYTES_PER_ELEMENT));
	for (let sparseIndex = 0; sparseIndex < sparse.count; ++sparseIndex) {
		const elementIndex = sparseIndices[sparseIndex];
		if (elementIndex >= accessor.count) {
			continue;
		}
		for (let componentIndex = 0; componentIndex < componentCount; ++componentIndex) {
			values[elementIndex * componentCount + componentIndex] = sparseValues[sparseIndex * componentCount + componentIndex];
		}
	}
	return values;
}

//==============================================================================
// 실수로 쓰는 접근자 읽기. (위치, 노멀, 텍스처 좌표, 움직임 값, KHR_mesh_quantization 의 정수 속성을 실수로 되풀이)
//   - 정규화(normalized) 정수는 glTF 명세의 공식으로 나눈다. (부호 없는 것은 c / 255, c / 65535, 부호 있는 것은 max(c / 127, -1), max(c / 32767, -1))
//   - 정규화가 아닌 정수는 값 그대로 실수로 옮긴다. (위치의 크기와 자리는 노드 변환이, 텍스처 좌표의 것은 KHR_texture_transform 이 맡는다)
//==============================================================================
/**
 * @param { object } json - glTF 의 JSON 덩어리.
 * @param { ArrayBuffer } binaryBuffer - GLB 의 바이너리 덩어리.
 * @param { number } accessorIndex - 접근자 차례.
 * @param { boolean } [isAlwaysNormalized] - 정수면 normalized 표시가 없어도 정규화로 읽을지. (명세가 늘 정규화로 정한 무게)
 * @returns { ArrayLike<number> } 실수 값. (실수 접근자는 읽은 Float32Array 그대로, 정수 접근자는 새 Float32Array)
 */
function readFloatAccessor(json, binaryBuffer, accessorIndex, isAlwaysNormalized = false) {
	const accessor = json.accessors[accessorIndex];
	const values = readAccessor(json, binaryBuffer, accessorIndex);
	if (accessor.componentType === FLOAT_COMPONENT_TYPE) {
		return values;
	}
	const divisor = NORMALIZED_DIVISORS[accessor.componentType];
	const isNormalized = divisor !== undefined && (accessor.normalized === true || isAlwaysNormalized);
	if (!isNormalized) {
		return System.Float32Array.from(values);
	}
	return System.Float32Array.from(values, (value) => {
		return System.Math.max(value / divisor, -1);
	});
}

//==============================================================================
// 무게 접근자 읽기. (정수로 담겼으면 0 ~ 1 로, glTF 명세가 무게의 정수는 늘 정규화로 정함)
//==============================================================================
/**
 * @param { object } json - glTF 의 JSON 덩어리.
 * @param { ArrayBuffer } binaryBuffer - GLB 의 바이너리 덩어리.
 * @param { number } accessorIndex - 접근자 차례.
 * @returns { ArrayLike<number> } 무게. (정수로 담겼으면 0 ~ 1 로 나눈 Float32Array)
 */
function readWeightAccessor(json, binaryBuffer, accessorIndex) {
	return readFloatAccessor(json, binaryBuffer, accessorIndex, true);
}

//==============================================================================
// 재질 텍스처의 KHR_texture_transform 을 텍스처 좌표에 구워 넣기. (변환이 없으면 받은 좌표 그대로)
//   - 명세의 차례대로 크기, 돌림(시계 반대, 라디안), 자리를 건다. uv' = offset + R(rotation) x (scale x uv)
//     R 은 u' = cos u + sin v, v' = -sin u + cos v 다. (명세의 GLSL 예는 부호가 반대지만 크로노스의 시험 모형 TextureTransformTest 와 공식 뷰어, three.js 가 이 방향이다)
//   - 프리미티브의 텍스처 좌표는 재질의 모든 텍스처가 함께 쓰므로, 바탕 텍스처(없으면 빛남 텍스처)의 변환을 건다. (gltfpack 같은 양자화 도구는 한 재질의 텍스처에 같은 변환을 준다)
//==============================================================================
/**
 * @param { ArrayLike<number> | null } uvs - 꼭짓점마다 텍스처 좌표 둘. (없으면 null)
 * @param { object | undefined } textureInfo - 재질의 텍스처 정보. { index, texCoord, extensions }
 * @param { number } texCoordIndex - uvs 가 몇 번 텍스처 좌표(TEXCOORD_n)인지.
 * @returns { ArrayLike<number> | null } 변환을 건 새 Float32Array. (변환이 없거나 다른 좌표 묶음의 것이면 받은 uvs)
 */
function applyTextureTransform(uvs, textureInfo, texCoordIndex) {
	if (uvs === null || textureInfo === undefined || textureInfo === null || textureInfo.extensions === undefined) {
		return uvs;
	}
	const transform = textureInfo.extensions.KHR_texture_transform;
	if (transform === undefined) {
		return uvs;
	}
	const baseTexCoord = typeof textureInfo.texCoord === "number" ? textureInfo.texCoord : 0;
	const transformTexCoord = typeof transform.texCoord === "number" ? transform.texCoord : baseTexCoord;
	if (transformTexCoord !== texCoordIndex) {
		return uvs;
	}
	const offset = System.Array.isArray(transform.offset) ? transform.offset : [0, 0];
	const scale = System.Array.isArray(transform.scale) ? transform.scale : [1, 1];
	const rotation = typeof transform.rotation === "number" ? transform.rotation : 0;
	const cosine = System.Math.cos(rotation);
	const sine = System.Math.sin(rotation);
	const result = new System.Float32Array(uvs.length);
	for (let valueIndex = 0; valueIndex + 1 < uvs.length; valueIndex += 2) {
		const scaledU = uvs[valueIndex] * scale[0];
		const scaledV = uvs[valueIndex + 1] * scale[1];
		result[valueIndex] = offset[0] + cosine * scaledU + sine * scaledV;
		result[valueIndex + 1] = offset[1] - sine * scaledU + cosine * scaledV;
	}
	return result;
}

//==============================================================================
// 꼭짓점 속성을 삼각형 꼭짓점마다 따로 풀기. (번호 차례대로 componentCount 씩 옮김, 범위 밖 번호는 0)
//==============================================================================
/**
 * @param { ArrayLike<number> } values - 꼭짓점마다 componentCount 개의 값.
 * @param { ArrayLike<number> } indices - 삼각형마다 꼭짓점 번호 셋.
 * @param { number } componentCount - 꼭짓점 하나의 값 수.
 * @returns { Float64Array } 번호마다 푼 값. (indices.length x componentCount 개)
 */
function unweldAttribute(values, indices, componentCount) {
	const result = new System.Float64Array(indices.length * componentCount);
	for (let cornerIndex = 0; cornerIndex < indices.length; ++cornerIndex) {
		for (let componentIndex = 0; componentIndex < componentCount; ++componentIndex) {
			const valueIndex = indices[cornerIndex] * componentCount + componentIndex;
			result[cornerIndex * componentCount + componentIndex] = valueIndex < values.length ? values[valueIndex] : 0;
		}
	}
	return result;
}

//==============================================================================
// 노멀이 없는 프리미티브의 평평한 노멀 짓기. (glTF 2.0 명세: 노멀이 없으면 삼각형마다 노멀 하나인 평평한 노멀이다)
//   - 꼭짓점을 삼각형마다 따로 풀고(번호는 0 부터 차례로), 삼각형마다 (p1 - p0) x (p2 - p0) 을 길이 1 로 줄여 세 꼭짓점에 준다. (넓이가 0 인 삼각형은 0)
//   - 없던 속성(null)은 null 그대로 둔다.
//==============================================================================
/**
 * @param { ArrayLike<number> } positions - 꼭짓점마다 [x, y, z].
 * @param { ArrayLike<number> } indices - 삼각형마다 꼭짓점 번호 셋.
 * @param { ArrayLike<number> | null } joints - 꼭짓점마다 뼈대 번호 넷.
 * @param { ArrayLike<number> | null } weights - 꼭짓점마다 무게 넷.
 * @param { ArrayLike<number> | null } uvs - 꼭짓점마다 텍스처 좌표 둘.
 * @param { ArrayLike<number> | null } uvs1 - 꼭짓점마다 2 번 텍스처 좌표 둘.
 * @returns { object } { positions, normals, indices, joints, weights, uvs, uvs1 } 삼각형마다 푼 것.
 */
function createFlatNormals(positions, indices, joints, weights, uvs, uvs1) {
	const flatPositions = unweldAttribute(positions, indices, 3);
	const flatNormals = new System.Float64Array(flatPositions.length);
	const triangleCount = System.Math.floor(flatPositions.length / 9);
	for (let triangleIndex = 0; triangleIndex < triangleCount; ++triangleIndex) {
		const offset = triangleIndex * 9;
		const firstEdgeX = flatPositions[offset + 3] - flatPositions[offset];
		const firstEdgeY = flatPositions[offset + 4] - flatPositions[offset + 1];
		const firstEdgeZ = flatPositions[offset + 5] - flatPositions[offset + 2];
		const secondEdgeX = flatPositions[offset + 6] - flatPositions[offset];
		const secondEdgeY = flatPositions[offset + 7] - flatPositions[offset + 1];
		const secondEdgeZ = flatPositions[offset + 8] - flatPositions[offset + 2];
		const crossX = firstEdgeY * secondEdgeZ - firstEdgeZ * secondEdgeY;
		const crossY = firstEdgeZ * secondEdgeX - firstEdgeX * secondEdgeZ;
		const crossZ = firstEdgeX * secondEdgeY - firstEdgeY * secondEdgeX;
		const length = System.Math.sqrt(crossX * crossX + crossY * crossY + crossZ * crossZ);
		if (length <= 0) {
			continue;
		}
		for (let cornerIndex = 0; cornerIndex < 3; ++cornerIndex) {
			flatNormals[offset + cornerIndex * 3] = crossX / length;
			flatNormals[offset + cornerIndex * 3 + 1] = crossY / length;
			flatNormals[offset + cornerIndex * 3 + 2] = crossZ / length;
		}
	}
	return {
		positions: flatPositions,
		normals: flatNormals,
		indices: System.Array.from({ length: indices.length }, (value, index) => {
			return index;
		}),
		joints: joints !== null ? unweldAttribute(joints, indices, 4) : null,
		weights: weights !== null ? unweldAttribute(weights, indices, 4) : null,
		uvs: uvs !== null ? unweldAttribute(uvs, indices, 2) : null,
		uvs1: uvs1 !== null ? unweldAttribute(uvs1, indices, 2) : null,
	};
}

//==============================================================================
// 프리미티브의 모프 타깃 읽기. (glTF 2.0 명세 primitive.targets 의 POSITION, NORMAL 델타, 이름은 mesh.extras.targetNames, 없으면 target 차례)
//   - 타깃 차례를 glTF 그대로 둔다. (POSITION 이 없는 타깃은 위치 델타 0, mesh.weights 의 차례와 맞는다)
//   - flatIndices 를 주면 평평한 노멀로 푼 몸이라 델타도 그 번호로 풀고 노멀 델타는 버린다. (평평한 노멀은 삼각형에서 셈한 것이라 노멀 델타가 맞지 않는다)
//==============================================================================
/**
 * @param { object } json - glTF 의 JSON 덩어리.
 * @param { ArrayBuffer } binaryBuffer - GLB 의 바이너리 덩어리.
 * @param { object } node - 프리미티브가 든 노드.
 * @param { object } primitive - glTF 프리미티브.
 * @param { ArrayLike<number> | null } flatIndices - 평평한 노멀로 풀 때의 원래 꼭짓점 번호. (풀지 않으면 null)
 * @returns { Array<object> } [{ name, positionDeltas, normalDeltas }] (타깃이 없으면 빈 배열)
 */
function readMorphTargets(json, binaryBuffer, node, primitive, flatIndices) {
	const primitiveTargets = System.Array.isArray(primitive.targets) ? primitive.targets : [];
	if (primitiveTargets.length === 0) {
		return [];
	}
	const mesh = json.meshes[node.mesh];
	const targetNames = mesh.extras !== undefined && mesh.extras !== null && System.Array.isArray(mesh.extras.targetNames) ? mesh.extras.targetNames : [];
	const vertexCount = json.accessors[primitive.attributes.POSITION].count;
	const morphTargets = [];
	for (let targetIndex = 0; targetIndex < primitiveTargets.length; ++targetIndex) {
		const target = primitiveTargets[targetIndex];
		let positionDeltas = target.POSITION !== undefined ? readFloatAccessor(json, binaryBuffer, target.POSITION) : new System.Float32Array(vertexCount * 3);
		let normalDeltas = target.NORMAL !== undefined && flatIndices === null ? readFloatAccessor(json, binaryBuffer, target.NORMAL) : null;
		if (flatIndices !== null) {
			positionDeltas = unweldAttribute(positionDeltas, flatIndices, 3);
			normalDeltas = null;
		}
		const name = typeof targetNames[targetIndex] === "string" ? targetNames[targetIndex] : `target${targetIndex}`;
		morphTargets.push({ name: name, positionDeltas: positionDeltas, normalDeltas: normalDeltas });
	}
	return morphTargets;
}

//==============================================================================
// 노드의 모프 기본 가중치. (glTF 2.0 명세: node.weights 가 있으면 그것, 없으면 mesh.weights, 둘 다 없으면 null 이라 모두 0)
//==============================================================================
/**
 * @param { object } json - glTF 의 JSON 덩어리.
 * @param { object } node - 메시 노드.
 * @returns { Array<number> | null } 타깃 차례의 기본 가중치.
 */
function readMorphDefaultWeights(json, node) {
	if (System.Array.isArray(node.weights)) {
		return node.weights;
	}
	const mesh = json.meshes[node.mesh];
	return System.Array.isArray(mesh.weights) ? mesh.weights : null;
}

//==============================================================================
// 필수 확장 확인. (extensionsRequired 에 읽지 못하는 확장이 있으면 오류를 던진다)
//==============================================================================
/**
 * @param { object } json - glTF 의 JSON 덩어리.
 */
function checkRequiredExtensions(json) {
	const requiredExtensions = System.Array.isArray(json.extensionsRequired) ? json.extensionsRequired : [];
	for (const extensionName of requiredExtensions) {
		if (SUPPORTED_EXTENSIONS.includes(extensionName)) {
			continue;
		}
		const message = UNSUPPORTED_EXTENSION_MESSAGES[extensionName];
		throw new System.Error(message !== undefined ? message : `GLB 의 필수 확장 ${extensionName} 은 읽지 못합니다.`);
	}
}

//==============================================================================
// 자리, 돌림(사원수), 크기로 행렬 짓기.
//==============================================================================
/**
 * @param { ArrayLike<number> } translation - [x, y, z] 자리.
 * @param { ArrayLike<number> } rotation - [x, y, z, w] 사원수.
 * @param { ArrayLike<number> } scale - [x, y, z] 크기.
 * @returns { Matrix4 } 자리 x 돌림 x 크기 행렬.
 */
function createTransformMatrix(translation, rotation, scale) {
	const matrix = Matrix4.createTranslation(translation[0], translation[1], translation[2]);
	const rotationMatrix = Matrix4.createRotationFromQuaternion({ x: rotation[0], y: rotation[1], z: rotation[2], w: rotation[3] });
	matrix.multiply(rotationMatrix);
	matrix.scale(scale[0], scale[1], scale[2]);
	return matrix;
}

//==============================================================================
// 노드의 자기 행렬. (matrix 가 있으면 그것, 아니면 자리, 돌림, 크기)
//==============================================================================
/**
 * @param { object } node - glTF 노드.
 * @returns { Matrix4 } 노드의 자기 행렬. (부모 행렬은 곱하지 않음)
 */
function readNodeMatrix(node) {
	if (System.Array.isArray(node.matrix)) {
		const matrix = Matrix4.createIdentity();
		const elements = matrix.getElements();
		elements.set(node.matrix);
		return matrix;
	}
	const translation = node.translation !== undefined ? node.translation : [0, 0, 0];
	const rotation = node.rotation !== undefined ? node.rotation : [0, 0, 0, 1];
	const scale = node.scale !== undefined ? node.scale : [1, 1, 1];
	return createTransformMatrix(translation, rotation, scale);
}

//==============================================================================
// 뼈대 메시의 쉬는 자세 크기. (본마다 본의 쉬는 월드 행렬 x inverseBindMatrices 의 균일 크기, 그 가운데값)
//   - 정수 위치(KHR_mesh_quantization)의 뼈대 메시는 되풀이 크기가 inverseBindMatrices 에 들어 있어, 메시 좌표 1 이 모형 좌표로 이만큼이다.
//   - 쉬는 자세가 묶은 자세와 같은 보통 모형에서 실수 위치면 1 에 가깝다.
//==============================================================================
/**
 * @param { object } json - glTF 의 JSON 덩어리.
 * @param { ArrayBuffer } binaryBuffer - GLB 의 바이너리 덩어리.
 * @param { object } skin - glTF skin.
 * @returns { number } 메시 좌표 1 의 모형 좌표 크기. (셀 수 없으면 1)
 * @private
 */
export function readSkinBindScale(json, binaryBuffer, skin) {
	const parentIndices = json.nodes.map(() => {
		return -1;
	});
	json.nodes.forEach((node, nodeIndex) => {
		if (System.Array.isArray(node.children)) {
			for (const childIndex of node.children) {
				parentIndices[childIndex] = nodeIndex;
			}
		}
	});
	const inverseBindMatrices = skin.inverseBindMatrices !== undefined ? readFloatAccessor(json, binaryBuffer, skin.inverseBindMatrices) : null;
	const scales = [];
	skin.joints.forEach((jointNodeIndex, jointIndex) => {
		const worldMatrix = Matrix4.createIdentity();
		for (let nodeIndex = jointNodeIndex; nodeIndex >= 0; nodeIndex = parentIndices[nodeIndex]) {
			const parentMatrix = readNodeMatrix(json.nodes[nodeIndex]);
			parentMatrix.multiply(worldMatrix);
			worldMatrix.getElements().set(parentMatrix.getElements());
		}
		if (inverseBindMatrices !== null) {
			const inverseBindMatrix = Matrix4.createIdentity();
			inverseBindMatrix.getElements().set(inverseBindMatrices.subarray(jointIndex * 16, jointIndex * 16 + 16));
			worldMatrix.multiply(inverseBindMatrix);
		}
		const elements = worldMatrix.getElements();
		const determinant = elements[0] * (elements[5] * elements[10] - elements[6] * elements[9]) - elements[4] * (elements[1] * elements[10] - elements[2] * elements[9]) + elements[8] * (elements[1] * elements[6] - elements[2] * elements[5]);
		const scale = System.Math.cbrt(System.Math.abs(determinant));
		if (scale > 0 && System.Number.isFinite(scale)) {
			scales.push(scale);
		}
	});
	if (scales.length === 0) {
		return 1;
	}
	scales.sort((first, second) => {
		return first - second;
	});
	return scales[System.Math.floor(scales.length / 2)];
}

//==============================================================================
// 프리미티브 하나 담기. (바깥선 껍데기는 바깥선 배열에, 나머지는 색과 빛남과 함께)
//   - 뼈대로 움직이는 프리미티브는 노드 행렬을 쓰지 않는다. (glTF 의 약속, 자리는 본이 정함)
//==============================================================================
/**
 * @param { MeshBuilder } builder - 담을 MeshBuilder.
 * @param { object } json - glTF 의 JSON 덩어리.
 * @param { ArrayBuffer } binaryBuffer - GLB 의 바이너리 덩어리.
 * @param { object } node - 프리미티브가 든 노드.
 * @param { object } primitive - glTF 프리미티브.
 * @param { Matrix4 } matrix - 부모까지 곱한 노드 행렬. (뼈대 프리미티브는 쓰지 않음)
 * @param { boolean } [isOutlineRebuilt] 바깥선 껍데기를 몸으로 새로 지으면 GLB 의 껍데기는 담지 않는다.
 * @param { object } [partNode] - 재질 범위의 nodeName 으로 쓸 부품 노드. (visitMeshNodes 가 넘긴 것, 없으면 node)
 * @param { string } [colorSpace] - 색 공간. (ColorSpace, 선형 바탕색을 꼭짓점 sRGB 색으로 바꾸는 곡선, gamma 면 pow 1 / 2.2, linear 면 sRGB 표준 곡선)
 * @param { string } [vertexColorUsage] - 꼭짓점 색의 쓰임. (ToonVertexColorUsage, 기본 color, detail 이면 COLOR_0 의 RGBA 를 무늬 칸에, baseColor 면 COLOR_0 의 RGB 를 몸 색에 곱함)
 * @param { boolean } [isMaterialFollowed] - glTF 재질의 면과 알파와 꼭짓점 색을 따를지. (기본 false, 참이면 재질 범위에 drawOptions 를 담고, 꼭짓점 색을 0 ~ 1 로 자르고, 음수 크기의 노드는 감기를 뒤집어 담는다)
 * @param { object | null } [mtoonOptions] - { isOutlineBuilt } MToon 을 따를 때 그 바깥선 껍데기를 지을지. (기본 null 이면 MToon 을 읽지 않는다)
 */
function addPrimitive(builder, json, binaryBuffer, node, primitive, matrix, isOutlineRebuilt = false, partNode = node, colorSpace = ColorSpace.gamma, vertexColorUsage = ToonVertexColorUsage.color, isMaterialFollowed = false, mtoonOptions = null) {
	const mode = primitive.mode !== undefined ? primitive.mode : TRIANGLES_MODE;
	const attributes = primitive.attributes;
	if (mode !== TRIANGLES_MODE || attributes.POSITION === undefined) {
		return;
	}
	let positions = readFloatAccessor(json, binaryBuffer, attributes.POSITION);
	let indices = null;
	if (primitive.indices !== undefined) {
		indices = readAccessor(json, binaryBuffer, primitive.indices);
		checkIndexRange(indices, positions.length / 3);
	}
	else {
		indices = System.Array.from({ length: positions.length / 3 }, (value, index) => {
			return index;
		});
	}
	const isSkinned = node.skin !== undefined && attributes.JOINTS_0 !== undefined && attributes.WEIGHTS_0 !== undefined;
	const partMatrix = isSkinned ? Matrix4.createIdentity() : matrix;
	let joints = isSkinned ? readAccessor(json, binaryBuffer, attributes.JOINTS_0) : null;
	let weights = isSkinned ? readWeightAccessor(json, binaryBuffer, attributes.WEIGHTS_0) : null;
	const material = primitive.material !== undefined && json.materials !== undefined ? json.materials[primitive.material] : {};
	const extras = material.extras !== undefined ? material.extras : {};
	if (extras.outline === true) {
		if (isOutlineRebuilt) {
			return;
		}
		const firstOutlineVertex = builder.getOutlineVertexCount();
		builder.addOutlineTriangles(positions, isMaterialFollowed ? readFacingIndices(indices, partMatrix) : indices, partMatrix, joints, weights);
		const outlineMorphTargets = readMorphTargets(json, binaryBuffer, node, primitive, null);
		if (outlineMorphTargets.length > 0) {
			builder.addOutlineMorphTargets(firstOutlineVertex, outlineMorphTargets, partMatrix);
		}
		return;
	}
	let normals = attributes.NORMAL !== undefined ? readFloatAccessor(json, binaryBuffer, attributes.NORMAL) : null;
	const pbrMetallicRoughness = material.pbrMetallicRoughness !== undefined ? material.pbrMetallicRoughness : {};
	const mtoon = mtoonOptions !== null ? readMtoonDescription(json, material) : null;
	const surfaceTextureInfo = pbrMetallicRoughness.baseColorTexture !== undefined ? pbrMetallicRoughness.baseColorTexture : material.emissiveTexture;
	const transformedTextureInfo = mtoon !== null && mtoon.uvTextureInfo !== null ? mtoon.uvTextureInfo : surfaceTextureInfo;
	const sourceUvs = attributes.TEXCOORD_0 !== undefined ? readFloatAccessor(json, binaryBuffer, attributes.TEXCOORD_0) : null;
	const sourceUvs1 = attributes.TEXCOORD_1 !== undefined ? readFloatAccessor(json, binaryBuffer, attributes.TEXCOORD_1) : null;
	let uvs = applyTextureTransform(sourceUvs, transformedTextureInfo, 0);
	let uvs1 = applyTextureTransform(sourceUvs1, transformedTextureInfo, 1);
	const sourceIndices = indices;
	const isFlatShaded = normals === null;
	if (normals === null) {
		// 노멀이 없으면 명세대로 평평한 노멀을 짓는다. (꼭짓점을 삼각형마다 따로 푼다)
		const flatPrimitive = createFlatNormals(positions, indices, joints, weights, uvs, uvs1);
		positions = flatPrimitive.positions;
		normals = flatPrimitive.normals;
		indices = flatPrimitive.indices;
		joints = flatPrimitive.joints;
		weights = flatPrimitive.weights;
		uvs = flatPrimitive.uvs;
		uvs1 = flatPrimitive.uvs1;
	}
	const baseColor = pbrMetallicRoughness.baseColorFactor !== undefined ? pbrMetallicRoughness.baseColorFactor : [1, 1, 1, 1];
	const color = readVertexBaseColor(baseColor, colorSpace);
	// 빛남은 바탕색에 곱하는 세기로 담는다. (셰이더는 바탕색 x 세기를 더함, MToon 은 그리기 꼴의 emissiveColor 로 색까지 담는다)
	let glow = 0;
	const emissiveImage = readTextureImage(json, material.emissiveTexture);
	if (System.Array.isArray(material.emissiveFactor) && emissiveImage < 0 && mtoon === null) {
		const emissiveMaximum = System.Math.max(material.emissiveFactor[0], material.emissiveFactor[1], material.emissiveFactor[2]);
		const baseMaximum = System.Math.max(baseColor[0], baseColor[1], baseColor[2], 0.001);
		glow = emissiveMaximum / baseMaximum;
	}
	const indexStart = builder.getIndexCount();
	const firstVertex = builder.getVertexCount();
	builder.addTriangles(positions, normals, isMaterialFollowed ? readFacingIndices(indices, partMatrix) : indices, partMatrix, color, glow, extras.basic === true, joints, weights, uvs, uvs1);
	if (vertexColorUsage === ToonVertexColorUsage.detail) {
		// 꼭짓점 색을 무늬 칸에. (평평한 노멀로 풀었으면 같은 번호로 푼다)
		const sourceVertexCount = json.accessors[attributes.POSITION].count;
		const colorValues = readVertexColorValues(json, binaryBuffer, attributes.COLOR_0, sourceVertexCount);
		builder.writeVertexDetails(firstVertex, isFlatShaded ? unweldAttribute(colorValues, sourceIndices, 4) : colorValues);
	}
	else if (vertexColorUsage === ToonVertexColorUsage.baseColor && attributes.COLOR_0 !== undefined && mtoon === null) {
		// 꼭짓점 색을 바탕색에 곱해 몸 색으로. (MToon 은 명세대로 꼭짓점 색을 읽지 않는다, 선형 값끼리 곱한 뒤 색 공간 곡선, 평평한 노멀로 풀었으면 같은 번호로 푼다)
		const sourceVertexCount = json.accessors[attributes.POSITION].count;
		const sourceColorValues = readVertexColorValues(json, binaryBuffer, attributes.COLOR_0, sourceVertexCount);
		const colorValues = isFlatShaded ? unweldAttribute(sourceColorValues, sourceIndices, 4) : sourceColorValues;
		const vertexColors = new System.Float64Array(colorValues.length / 4 * 3);
		for (let vertexIndex = 0; vertexIndex < colorValues.length / 4; ++vertexIndex) {
			const vertexColor = readVertexBaseColor([0, 1, 2].map((channelIndex) => {
				const colorValue = colorValues[vertexIndex * 4 + channelIndex];
				return baseColor[channelIndex] * (isMaterialFollowed ? System.Math.max(0, System.Math.min(1, colorValue)) : colorValue);
			}), colorSpace);
			vertexColors.set(vertexColor, vertexIndex * 3);
		}
		builder.writeVertexColors(firstVertex, vertexColors);
	}
	// 모프 타깃. (몸 꼭짓점과 같은 차례, 평평한 노멀로 풀었으면 델타도 같이 푼다)
	const morphTargets = readMorphTargets(json, binaryBuffer, node, primitive, isFlatShaded ? sourceIndices : null);
	if (morphTargets.length > 0) {
		builder.addMorphTargets(firstVertex, morphTargets, partMatrix, readMorphDefaultWeights(json, node));
	}
	const indexCount = builder.getIndexCount() - indexStart;
	const materialRange = createMaterialRange(json, primitive, partNode, indexStart, indexCount, uvs !== null);
	if (isMaterialFollowed) {
		materialRange.drawOptions = createSurfaceDrawOptions(material, indexStart, indexCount);
	}
	if (mtoonOptions !== null) {
		materialRange.mtoon = mtoon;
	}
	if (mtoon !== null) {
		System.Object.assign(materialRange.drawOptions, createMtoonDrawOptions(mtoon, materialRange.alphaMode, colorSpace));
		const outlineIndexStart = builder.getOutlineIndexCount();
		if (mtoonOptions.isOutlineBuilt && isMtoonOutlined(mtoon)) {
			// 바깥선은 재질마다 굵기와 색이 달라 이 프리미티브만의 껍데기를 짓는다.
			const shellOptions = { colorSpace: colorSpace, isMaterialFollowed: true, primitives: [primitive], uvTextureInfo: transformedTextureInfo, isModelWidth: true };
			addRebuiltOutline(builder, json, binaryBuffer, node, matrix, mtoon.outlineWidthFactor, false, shellOptions);
		}
		const outlineIndexCount = builder.getOutlineIndexCount() - outlineIndexStart;
		if (outlineIndexCount > 0) {
			System.Object.assign(materialRange.drawOptions, { hasOutline: true, outlineIndexStart: outlineIndexStart, outlineIndexCount: outlineIndexCount });
		}
	}
	builder.addMaterialRange(materialRange);
}

//==============================================================================
// 프리미티브의 재질 범위. (그리기 꼴과 MToon 서술은 부르는 쪽이 얹는다)
//==============================================================================
/**
 * @param { object } json - glTF 의 JSON 덩어리.
 * @param { object } primitive - glTF 프리미티브.
 * @param { object } partNode - 재질 범위의 nodeName 으로 쓸 부품 노드.
 * @param { number } indexStart - 첫 번호.
 * @param { number } indexCount - 번호 수.
 * @param { boolean } hasUv - UV 가 있는지.
 * @returns { object } 재질 범위.
 */
function createMaterialRange(json, primitive, partNode, indexStart, indexCount, hasUv) {
	const material = primitive.material !== undefined && json.materials !== undefined ? json.materials[primitive.material] : {};
	const pbrMetallicRoughness = material.pbrMetallicRoughness !== undefined ? material.pbrMetallicRoughness : {};
	return {
		name: typeof material.name === "string" ? material.name : "",
		materialIndex: primitive.material !== undefined ? primitive.material : -1,
		nodeName: typeof partNode.name === "string" ? partNode.name : "",
		indexStart: indexStart,
		indexCount: indexCount,
		extras: material.extras !== undefined ? material.extras : {},
		alphaMode: typeof material.alphaMode === "string" ? material.alphaMode : "OPAQUE",
		alphaCutoff: typeof material.alphaCutoff === "number" ? material.alphaCutoff : 0.5,
		baseColorFactor: pbrMetallicRoughness.baseColorFactor !== undefined ? pbrMetallicRoughness.baseColorFactor.slice(0, 4) : [1, 1, 1, 1],
		emissiveFactor: System.Array.isArray(material.emissiveFactor) ? material.emissiveFactor.slice(0, 3) : [0, 0, 0],
		baseColorImage: readTextureImage(json, pbrMetallicRoughness.baseColorTexture),
		emissiveImage: readTextureImage(json, material.emissiveTexture),
		hasUv: hasUv,
	};
}

//==============================================================================
// 뼈대 모형(SkinnedModel)의 드로어블마다의 재질 범위. (MToon 을 따른다, 기하는 읽지 않는다)
// - 차례는 SkinnedModel 의 드로어블과 같은 노드 번호 차례다. (readGlbArrays 의 재질 범위는 장면 나무를 도는 차례라 다를 수 있다)
// - 드로어블은 저마다 제 모형이라 그리기 꼴에 번호 범위가 없다. 바탕색은 꼭짓점에 굽지 않으므로 tintColor 로 담는다.
//==============================================================================
/**
 * @param { ArrayBuffer } arrayBuffer - GLB 파일 전체.
 * @param { string } colorSpace - 색 공간. (ColorSpace)
 * @returns { Array<object> } 재질 범위. (indexStart 와 indexCount 는 0)
 * @private
 */
export function readGlbDrawableRanges(arrayBuffer, colorSpace) {
	const { json } = readGlbChunks(arrayBuffer);
	json.materials = readMtoonMaterials(json);
	const materialRanges = [];
	for (const node of json.nodes) {
		if (node.mesh === undefined) {
			continue;
		}
		for (const primitive of json.meshes[node.mesh].primitives) {
			const materialRange = createMaterialRange(json, primitive, node, 0, 0, primitive.attributes.TEXCOORD_0 !== undefined);
			const material = json.materials[primitive.material] !== undefined ? json.materials[primitive.material] : {};
			const { indexStart, indexCount, ...drawOptions } = createSurfaceDrawOptions(material, 0, 0);
			const mtoon = readMtoonDescription(json, material);
			if (mtoon !== null) {
				System.Object.assign(drawOptions, createMtoonDrawOptions(mtoon, materialRange.alphaMode, colorSpace), { hasOutline: isMtoonOutlined(mtoon) });
			}
			drawOptions.tintColor = [...readVertexBaseColor(materialRange.baseColorFactor, colorSpace), 1];
			materialRanges.push(System.Object.assign(materialRange, { drawOptions: drawOptions, mtoon: mtoon }));
		}
	}
	return materialRanges;
}

//==============================================================================
// 재질 범위를 그대로 그릴 그리기 꼴. (스킨 모형의 LitMaterial 과 같은 풀이 resolveSurfaceDescription 을 툰 그리기 꼴로)
// - MASK 의 바탕색 알파는 문턱을 그 값으로 나눠 넣는다. (alpha 로 주면 비치는 것이 된다) 1 을 넘는 문턱은 모두 버린다.
// - BLEND 는 미리 곱한 알파로 섞는다. (곧은 알파와 같은 색이고, 불투명도가 1 이어도 비치는 것으로 그린다)
// - 바깥선 껍데기는 재질마다 나뉘지 않아 끈다. (범위마다 껍데기 전체를 겹쳐 그리지 않게, 따로 한 번 그린다)
//==============================================================================
/**
 * @param { object } material - glTF 재질. (주지 않은 프리미티브는 빈 객체)
 * @param { number } indexStart - 재질 범위의 첫 번호.
 * @param { number } indexCount - 재질 범위의 번호 수.
 * @returns { object } 그리기 꼴. ({ indexStart, indexCount, hasOutline, cullMode } 와 쓰는 것만 isAlphaIgnored, alphaCutoff, alpha, blendMode)
 * @private
 */
export function createSurfaceDrawOptions(material, indexStart, indexCount) {
	const surface = resolveSurfaceDescription(readGltfSurfaceDescription(material));
	const drawOptions = { indexStart: indexStart, indexCount: indexCount, hasOutline: false, cullMode: surface.cullMode };
	if (surface.isAlphaIgnored) {
		drawOptions.isAlphaIgnored = true;
	}
	if (surface.alphaCutoff > 0) {
		drawOptions.alphaCutoff = surface.maskOpacity > 0 ? surface.alphaCutoff / surface.maskOpacity : DISCARD_ALL_ALPHA_CUTOFF;
	}
	if (surface.opacity < 1) {
		drawOptions.alpha = System.Math.max(0, surface.opacity);
	}
	if (surface.isBlended) {
		drawOptions.blendMode = ToonBlendMode.premultiplied;
	}
	return drawOptions;
}

//==============================================================================
// 행렬이 거울에 비추면 감기를 뒤집은 번호. (세모마다 둘째와 셋째를 바꾼다, 아니면 받은 것 그대로)
// - glTF 2.0 #instantiation "When a mesh primitive uses any triangle-based topology (i.e., triangles, triangle strip, or triangle fan), the determinant of the node's global transform defines the winding order of that primitive."
//==============================================================================
/**
 * @param { ArrayLike<number> } indices - 세모의 꼭짓점 번호.
 * @param { Matrix4 } matrix - 꼭짓점에 곱할 노드 행렬.
 * @returns { ArrayLike<number> } 담을 번호.
 */
function readFacingIndices(indices, matrix) {
	if (readMatrixDeterminant(matrix.getElements()) >= 0) {
		return indices;
	}
	const facingIndices = System.Array.from(indices);
	for (let offset = 0; offset + 2 < facingIndices.length; offset += 3) {
		facingIndices[offset + 1] = indices[offset + 2];
		facingIndices[offset + 2] = indices[offset + 1];
	}
	return facingIndices;
}

//==============================================================================
// 재질의 텍스처 정보가 가리키는 그림 차례. (textures[index].source, 없으면 -1)
//==============================================================================
/**
 * @param { object } json - glTF 의 JSON 덩어리.
 * @param { object | undefined } textureInfo { index, texCoord }
 * @returns { number } images 의 차례. (없으면 -1)
 */
function readTextureImage(json, textureInfo) {
	if (textureInfo === undefined || textureInfo === null || typeof textureInfo.index !== "number" || json.textures === undefined) {
		return -1;
	}
	const texture = json.textures[textureInfo.index];
	if (texture === undefined || typeof texture.source !== "number") {
		return -1;
	}
	return texture.source;
}

//==============================================================================
// 몸으로 새로 지을 바깥선 껍데기의 굵기. (그 노드에 이름 끝이 ".outline" 인 짝이 없고 addedParts 에도 없으면 null, 부품마다 따로 준 굵기가 있으면 그것, 굵기가 0 이하면 짓지 않아 null)
//==============================================================================
/**
 * @param { object } node - glTF 노드.
 * @param { Set<string> } nodeNames - GLB 의 모든 노드 이름.
 * @param { object } outlineOptions { width, partWidths, addedParts }
 * @returns { number | null } 껍데기 굵기. (짓지 않으면 null)
 */
function readRebuiltOutlineWidth(node, nodeNames, outlineOptions) {
	const nodeName = typeof node.name === "string" ? node.name : "";
	const addedParts = outlineOptions.addedParts !== undefined ? outlineOptions.addedParts : [];
	if (!nodeNames.has(nodeName + OUTLINE_NODE_SUFFIX) && !addedParts.includes(nodeName)) {
		return null;
	}
	const partWidths = outlineOptions.partWidths !== undefined ? outlineOptions.partWidths : {};
	const partWidth = partWidths[nodeName];
	const width = partWidth !== undefined ? partWidth : outlineOptions.width;
	return width > 0 ? width : null;
}

//==============================================================================
// 재질의 선형 baseColorFactor 를 꼭짓점 sRGB 색으로. (감마 색 공간은 pow 1 / 2.2, 선형 색 공간은 sRGB 표준 곡선)
//==============================================================================
/**
 * @param { Array<number> } baseColor - 선형 [r, g, b, a].
 * @param { string } colorSpace - 색 공간. (ColorSpace)
 * @returns { Array<number> } sRGB [r, g, b].
 */
function readVertexBaseColor(baseColor, colorSpace) {
	return [0, 1, 2].map((channelIndex) => {
		if (colorSpace === ColorSpace.linear) {
			const linear = System.Math.min(1, System.Math.max(0, baseColor[channelIndex]));
			return linear <= 0.0031308 ? linear * 12.92 : 1.055 * System.Math.pow(linear, 1 / 2.4) - 0.055;
		}
		return System.Math.pow(System.Math.max(0, baseColor[channelIndex]), 1 / 2.2);
	});
}

//==============================================================================
// 노드의 몸으로 바깥선 껍데기 짓기. (색마다 나뉜 프리미티브를 이어 붙여 한 번에 넘김, 바깥선 재질은 뺌, 노멀이 없는 것은 평평한 노멀로)
//   - isWidthFromVertexColor 면 꼭짓점마다 COLOR_0 의 알파를 굵기 배로 넘긴다. (VEC3 이거나 COLOR_0 이 없는 프리미티브의 꼭짓점은 1, 정수 색은 glTF 명세대로 정규화로 읽음)
//   - 점마다 그 프리미티브의 재질 색(sRGB, 몸과 같은 곡선)과 TEXCOORD_0(KHR_texture_transform 을 구운 것)을 넘긴다. (UV 가 없는 프리미티브의 점은 0)
//   - shellReadOptions.depthChannel 을 주면 점마다 COLOR_0 의 그 채널 x depthScale 을 깊이 밀기로 넘긴다. (COLOR_0 이 없는 프리미티브의 점은 0)
//==============================================================================
/**
 * @param { MeshBuilder } builder - 담을 MeshBuilder.
 * @param { object } json - glTF 의 JSON 덩어리.
 * @param { ArrayBuffer } binaryBuffer - GLB 의 바이너리 덩어리.
 * @param { object } node - 껍데기를 지을 메시 노드.
 * @param { Matrix4 } matrix - 부모까지 곱한 노드 행렬. (뼈대 노드는 쓰지 않음)
 * @param { number } outlineWidth - 껍데기 굵기. (모형 좌표, 정수 위치 뼈대 메시는 readSkinBindScale 로 나눠 메시 좌표로 바꿈)
 * @param { boolean } [isWidthFromVertexColor] - COLOR_0 의 알파를 꼭짓점마다의 굵기 배로 쓸지. (기본 false)
 * @param { object } [shellReadOptions] - { colorSpace, depthChannel, depthScale, isMaterialFollowed } 껍데기 점의 색 곡선(ColorSpace, 기본 gamma)과 깊이 밀기 채널("r", "g", "b", 기본 null 이면 담지 않음)과 배(기본 1), 음수 크기의 노드의 감기를 뒤집을지(기본 false).
 *   { primitives, uvTextureInfo, isModelWidth } 는 껍데기를 지을 프리미티브(기본 노드의 메시 모두)와 텍스처 좌표의 옮김을 읽을 텍스처 정보(기본 바탕 텍스처)와 실수 위치 뼈대 메시의 굵기도 모형 좌표로 볼지(기본 false).
 */
function addRebuiltOutline(builder, json, binaryBuffer, node, matrix, outlineWidth, isWidthFromVertexColor = false, shellReadOptions = {}) {
	const shellColorSpace = shellReadOptions.colorSpace !== undefined ? shellReadOptions.colorSpace : ColorSpace.gamma;
	const depthChannelIndex = shellReadOptions.depthChannel !== undefined && shellReadOptions.depthChannel !== null && VERTEX_COLOR_CHANNEL_INDEX_TABLE[shellReadOptions.depthChannel] !== undefined ? VERTEX_COLOR_CHANNEL_INDEX_TABLE[shellReadOptions.depthChannel] : -1;
	const depthScale = typeof shellReadOptions.depthScale === "number" && System.Number.isFinite(shellReadOptions.depthScale) ? shellReadOptions.depthScale : 1;
	const positions = [];
	const normals = [];
	const indices = [];
	const colors = [];
	const uvs = [];
	const depthOffsets = depthChannelIndex >= 0 ? [] : null;
	let hasUv = false;
	const widthScales = isWidthFromVertexColor ? [] : null;
	const isSkinned = node.skin !== undefined;
	const joints = isSkinned ? [] : null;
	const weights = isSkinned ? [] : null;
	const morphTargetLists = []; // 타깃 차례마다 { name, positionDeltas } (껍데기 꼭짓점 차례로 이어 붙임)
	let hasIntegerPositions = false;
	const shellPrimitives = shellReadOptions.primitives !== undefined ? shellReadOptions.primitives : json.meshes[node.mesh].primitives;
	for (const primitive of shellPrimitives) {
		const mode = primitive.mode !== undefined ? primitive.mode : TRIANGLES_MODE;
		const attributes = primitive.attributes;
		if (mode !== TRIANGLES_MODE || attributes.POSITION === undefined) {
			continue;
		}
		const material = primitive.material !== undefined && json.materials !== undefined ? json.materials[primitive.material] : {};
		const extras = material.extras !== undefined ? material.extras : {};
		const hasSkin = attributes.JOINTS_0 !== undefined && attributes.WEIGHTS_0 !== undefined;
		if (extras.outline === true || hasSkin !== isSkinned) {
			continue;
		}
		const startIndex = positions.length / 3;
		hasIntegerPositions = hasIntegerPositions || json.accessors[attributes.POSITION].componentType !== FLOAT_COMPONENT_TYPE;
		let primitivePositions = readFloatAccessor(json, binaryBuffer, attributes.POSITION);
		let primitiveNormals = attributes.NORMAL !== undefined ? readFloatAccessor(json, binaryBuffer, attributes.NORMAL) : null;
		let primitiveIndices = null;
		if (primitive.indices !== undefined) {
			primitiveIndices = readAccessor(json, binaryBuffer, primitive.indices);
			checkIndexRange(primitiveIndices, primitivePositions.length / 3);
		}
		else {
			primitiveIndices = System.Array.from({ length: primitivePositions.length / 3 }, (value, index) => {
				return index;
			});
		}
		let primitiveJoints = isSkinned ? readAccessor(json, binaryBuffer, attributes.JOINTS_0) : null;
		let primitiveWeights = isSkinned ? readWeightAccessor(json, binaryBuffer, attributes.WEIGHTS_0) : null;
		let primitiveWidthScales = isWidthFromVertexColor ? readVertexColorAlphas(json, binaryBuffer, attributes.COLOR_0, primitivePositions.length / 3) : null;
		const primitiveMorphTargets = readMorphTargets(json, binaryBuffer, node, primitive, primitiveNormals === null ? primitiveIndices : null);
		// 껍데기 점의 텍스처 좌표와 깊이 밀기. (몸과 같은 TEXCOORD_0, 깊이 밀기는 COLOR_0 의 한 채널 x 배)
		const pbrMetallicRoughness = material.pbrMetallicRoughness !== undefined ? material.pbrMetallicRoughness : {};
		const surfaceTextureInfo = pbrMetallicRoughness.baseColorTexture !== undefined ? pbrMetallicRoughness.baseColorTexture : material.emissiveTexture;
		const transformedTextureInfo = shellReadOptions.uvTextureInfo !== undefined ? shellReadOptions.uvTextureInfo : surfaceTextureInfo;
		let primitiveUvs = applyTextureTransform(attributes.TEXCOORD_0 !== undefined ? readFloatAccessor(json, binaryBuffer, attributes.TEXCOORD_0) : null, transformedTextureInfo, 0);
		let primitiveDepthOffsets = null;
		if (depthOffsets !== null) {
			const vertexCount = primitivePositions.length / 3;
			primitiveDepthOffsets = new System.Float64Array(vertexCount);
			if (attributes.COLOR_0 !== undefined) {
				const colorValues = readVertexColorValues(json, binaryBuffer, attributes.COLOR_0, vertexCount);
				for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
					primitiveDepthOffsets[vertexIndex] = colorValues[vertexIndex * 4 + depthChannelIndex] * depthScale;
				}
			}
		}
		if (primitiveNormals === null) {
			// 노멀이 없으면 몸과 같이 평평한 노멀로 짓는다. (껍데기는 같은 자리 점을 함께 밀어 이어진다)
			if (primitiveWidthScales !== null) {
				primitiveWidthScales = unweldAttribute(primitiveWidthScales, primitiveIndices, 1);
			}
			if (primitiveDepthOffsets !== null) {
				primitiveDepthOffsets = unweldAttribute(primitiveDepthOffsets, primitiveIndices, 1);
			}
			const flatPrimitive = createFlatNormals(primitivePositions, primitiveIndices, primitiveJoints, primitiveWeights, primitiveUvs, null);
			primitivePositions = flatPrimitive.positions;
			primitiveNormals = flatPrimitive.normals;
			primitiveIndices = flatPrimitive.indices;
			primitiveJoints = flatPrimitive.joints;
			primitiveWeights = flatPrimitive.weights;
			primitiveUvs = flatPrimitive.uvs;
		}
		const primitiveColor = readVertexBaseColor(pbrMetallicRoughness.baseColorFactor !== undefined ? pbrMetallicRoughness.baseColorFactor : [1, 1, 1, 1], shellColorSpace);
		const primitiveVertexCount = primitivePositions.length / 3;
		hasUv = hasUv || primitiveUvs !== null;
		for (let vertexIndex = 0; vertexIndex < primitiveVertexCount; ++vertexIndex) {
			colors.push(primitiveColor[0], primitiveColor[1], primitiveColor[2]);
			uvs.push(primitiveUvs !== null ? primitiveUvs[vertexIndex * 2] : 0, primitiveUvs !== null ? primitiveUvs[vertexIndex * 2 + 1] : 0);
			if (depthOffsets !== null) {
				depthOffsets.push(primitiveDepthOffsets[vertexIndex]);
			}
		}
		for (let valueIndex = 0; valueIndex < primitivePositions.length; ++valueIndex) {
			positions.push(primitivePositions[valueIndex]);
			normals.push(primitiveNormals[valueIndex]);
		}
		// 모프 타깃도 같은 차례로 잇는다. (타깃이 모자란 프리미티브는 0)
		const morphTargetCount = System.Math.max(morphTargetLists.length, primitiveMorphTargets.length);
		for (let targetIndex = 0; targetIndex < morphTargetCount; ++targetIndex) {
			if (targetIndex >= morphTargetLists.length) {
				morphTargetLists.push({ name: primitiveMorphTargets[targetIndex].name, positionDeltas: new System.Array(startIndex * 3).fill(0) });
			}
			const deltaList = morphTargetLists[targetIndex].positionDeltas;
			const primitiveDeltas = targetIndex < primitiveMorphTargets.length ? primitiveMorphTargets[targetIndex].positionDeltas : null;
			for (let valueIndex = 0; valueIndex < primitivePositions.length; ++valueIndex) {
				deltaList.push(primitiveDeltas !== null ? primitiveDeltas[valueIndex] : 0);
			}
		}
		if (widthScales !== null) {
			for (let vertexIndex = 0; vertexIndex < primitiveWidthScales.length; ++vertexIndex) {
				widthScales.push(primitiveWidthScales[vertexIndex]);
			}
		}
		for (const index of primitiveIndices) {
			indices.push(startIndex + index);
		}
		if (isSkinned) {
			for (let valueIndex = 0; valueIndex < primitiveJoints.length; ++valueIndex) {
				joints.push(primitiveJoints[valueIndex]);
				weights.push(primitiveWeights[valueIndex]);
			}
		}
	}
	if (indices.length === 0) {
		return;
	}
	const partMatrix = isSkinned ? Matrix4.createIdentity() : matrix;
	const shellIndices = shellReadOptions.isMaterialFollowed === true ? readFacingIndices(indices, partMatrix) : indices;
	// 정수 위치 뼈대 메시는 메시 좌표가 양자화 칸이라, 굵기를 쉬는 자세의 모형 좌표로 맞춘다. (실수 위치는 메시 좌표 그대로)
	const isWidthConverted = isSkinned && (hasIntegerPositions || shellReadOptions.isModelWidth === true);
	const shellWidth = isWidthConverted ? outlineWidth / readSkinBindScale(json, binaryBuffer, json.skins[node.skin]) : outlineWidth;
	const firstOutlineVertex = builder.getOutlineVertexCount();
	builder.addTriangleShell(positions, normals, shellIndices, partMatrix, shellWidth, joints, weights, widthScales, { colors: colors, uvs: hasUv ? uvs : null, depthOffsets: depthOffsets });
	if (morphTargetLists.length > 0) {
		builder.addOutlineMorphTargets(firstOutlineVertex, morphTargetLists, partMatrix);
	}
}

//==============================================================================
// 꼭짓점 색 COLOR_0 의 알파. (꼭짓점마다 하나, VEC3 이거나 COLOR_0 이 없으면 모두 1, 정수 색은 glTF 명세대로 늘 정규화로 읽음)
//==============================================================================
/**
 * @param { object } json - glTF 의 JSON 덩어리.
 * @param { ArrayBuffer } binaryBuffer - GLB 의 바이너리 덩어리.
 * @param { number | undefined } accessorIndex - COLOR_0 접근자 차례. (없으면 undefined)
 * @param { number } vertexCount - 꼭짓점 수.
 * @returns { Float32Array } 꼭짓점마다의 알파.
 */
function readVertexColorAlphas(json, binaryBuffer, accessorIndex, vertexCount) {
	const alphas = new System.Float32Array(vertexCount).fill(1);
	if (accessorIndex === undefined || json.accessors[accessorIndex].type !== "VEC4") {
		return alphas;
	}
	const colors = readFloatAccessor(json, binaryBuffer, accessorIndex, true);
	for (let vertexIndex = 0; vertexIndex < vertexCount && vertexIndex * 4 + 3 < colors.length; ++vertexIndex) {
		alphas[vertexIndex] = colors[vertexIndex * 4 + 3];
	}
	return alphas;
}

//==============================================================================
// 읽기 꼴의 꼭짓점 색 쓰임. (readOptions.vertexColorUsage 가 detail 이면 detail, baseColor 면 baseColor, 아니면 기본 color, isMaterialFollowed 나 isMtoonFollowed 를 켰으면 그 자리는 baseColor)
//==============================================================================
/**
 * @param { object | null } readOptions - 읽기 꼴. ({ vertexColorUsage, isMaterialFollowed, isMtoonFollowed })
 * @returns { string } ToonVertexColorUsage 값.
 */
function readVertexColorUsage(readOptions) {
	if (readOptions === null || readOptions === undefined) {
		return ToonVertexColorUsage.color;
	}
	if (readOptions.vertexColorUsage === ToonVertexColorUsage.detail) {
		return ToonVertexColorUsage.detail;
	}
	if (readOptions.vertexColorUsage === ToonVertexColorUsage.baseColor || readOptions.isMaterialFollowed === true || readOptions.isMtoonFollowed === true) {
		return ToonVertexColorUsage.baseColor;
	}
	return ToonVertexColorUsage.color;
}

//==============================================================================
// 읽기 꼴이 MToon 을 따르는지.
//==============================================================================
/**
 * @param { object | null } readOptions - 읽기 꼴. ({ isMtoonFollowed })
 * @returns { boolean } 따르면 true.
 */
function readIsMtoonFollowed(readOptions) {
	return readOptions !== null && readOptions !== undefined && readOptions.isMtoonFollowed === true;
}

//==============================================================================
// MToon 을 따르는 읽기의 준비. (VRM 0.x 의 재질을 1.0 꼴로 바꿔 JSON 에 넣고 addPrimitive 의 mtoonOptions 를 돌려준다)
// - 바깥선 껍데기는 outlineOptions 의 width 가 0 일 때만 짓지 않는다.
//==============================================================================
/**
 * @param { object } json - glTF 의 JSON 덩어리. (이번 읽기의 것, materials 를 바꾼다)
 * @param { object | null } outlineOptions - 바깥선 꼴.
 * @returns { { isOutlineBuilt: boolean } } mtoonOptions.
 */
function prepareMtoonRead(json, outlineOptions) {
	json.materials = readMtoonMaterials(json);
	return { isOutlineBuilt: outlineOptions === null || outlineOptions.width !== 0 };
}

//==============================================================================
// 노드의 껍데기에 넣을 프리미티브. (MToon 은 제 껍데기를 따로 지어 뺀다)
//==============================================================================
/**
 * @param { object } json - glTF 의 JSON 덩어리.
 * @param { object } node - 메시 노드.
 * @returns { Array<object> } MToon 이 아닌 프리미티브.
 */
function readUnfollowedPrimitives(json, node) {
	return json.meshes[node.mesh].primitives.filter((primitive) => {
		const material = primitive.material !== undefined && json.materials !== undefined ? json.materials[primitive.material] : {};
		return readMtoonDescription(json, material) === null;
	});
}

//==============================================================================
// 꼭짓점 색 COLOR_0 의 RGBA. (꼭짓점마다 넷, VEC3 이면 A 가 1, COLOR_0 이 없으면 glTF 의 기본값대로 모두 1, 정수 색은 glTF 명세대로 늘 정규화로 읽음)
//==============================================================================
/**
 * @param { object } json - glTF 의 JSON 덩어리.
 * @param { ArrayBuffer } binaryBuffer - GLB 의 바이너리 덩어리.
 * @param { number | undefined } accessorIndex - COLOR_0 접근자 차례. (없으면 undefined)
 * @param { number } vertexCount - 꼭짓점 수.
 * @returns { Float64Array } 꼭짓점마다의 [r, g, b, a].
 */
function readVertexColorValues(json, binaryBuffer, accessorIndex, vertexCount) {
	const values = new System.Float64Array(vertexCount * 4).fill(1);
	if (accessorIndex === undefined) {
		return values;
	}
	const componentCount = json.accessors[accessorIndex].type === "VEC4" ? 4 : 3;
	const colors = readFloatAccessor(json, binaryBuffer, accessorIndex, true);
	for (let vertexIndex = 0; vertexIndex < vertexCount && (vertexIndex + 1) * componentCount <= colors.length; ++vertexIndex) {
		for (let componentIndex = 0; componentIndex < componentCount; ++componentIndex) {
			values[vertexIndex * 4 + componentIndex] = colors[vertexIndex * componentCount + componentIndex];
		}
	}
	return values;
}

//==============================================================================
// 노드 이름 모음. (이름이 없는 노드는 빈 글자)
//==============================================================================
/**
 * @param { object } json - glTF 의 JSON 덩어리.
 * @returns { Set<string> } 노드 이름 모음.
 */
function readNodeNames(json) {
	const nodeNames = json.nodes.map((node) => {
		return typeof node.name === "string" ? node.name : "";
	});
	return new System.Set(nodeNames);
}

//==============================================================================
// 뼈대와 움직임 읽기. (없으면 null, 첫 skin 만)
//   - { joints: 본 노드 번호, inverseBindMatrices: 본마다 16, nodes: [{ name, parentIndex, translation, rotation, scale, matrix }], animations: { 이름: { duration, channels, extras } } }
//==============================================================================
/**
 * @param { object } json - glTF 의 JSON 덩어리.
 * @param { ArrayBuffer } binaryBuffer - GLB 의 바이너리 덩어리.
 * @returns { object | null } { joints, inverseBindMatrices, nodes, animations } 뼈대와 움직임. (skin 이 없으면 null)
 */
function readSkeleton(json, binaryBuffer) {
	if (!System.Array.isArray(json.skins) || json.skins.length === 0) {
		return null;
	}
	const skin = json.skins[0];
	const parentIndices = json.nodes.map(() => {
		return -1;
	});
	json.nodes.forEach((node, nodeIndex) => {
		if (System.Array.isArray(node.children)) {
			for (const childIndex of node.children) {
				parentIndices[childIndex] = nodeIndex;
			}
		}
	});
	const nodes = json.nodes.map((node, nodeIndex) => {
		return {
			name: typeof node.name === "string" ? node.name : "",
			parentIndex: parentIndices[nodeIndex],
			translation: node.translation !== undefined ? node.translation : [0, 0, 0],
			rotation: node.rotation !== undefined ? node.rotation : [0, 0, 0, 1],
			scale: node.scale !== undefined ? node.scale : [1, 1, 1],
			matrix: System.Array.isArray(node.matrix) ? node.matrix : null,
		};
	});
	let inverseBindMatrices = null;
	if (skin.inverseBindMatrices !== undefined) {
		inverseBindMatrices = System.Float32Array.from(readFloatAccessor(json, binaryBuffer, skin.inverseBindMatrices));
	}
	else {
		inverseBindMatrices = new System.Float32Array(skin.joints.length * 16);
		for (let jointIndex = 0; jointIndex < skin.joints.length; ++jointIndex) {
			const identityElements = Matrix4.createIdentity().getElements();
			inverseBindMatrices.set(identityElements, jointIndex * 16);
		}
	}
	const animations = {};
	const sourceAnimations = System.Array.isArray(json.animations) ? json.animations : [];
	for (const animation of sourceAnimations) {
		const channels = [];
		let duration = 0;
		for (const channel of animation.channels) {
			const sampler = animation.samplers[channel.sampler];
			const times = readFloatAccessor(json, binaryBuffer, sampler.input);
			const values = readFloatAccessor(json, binaryBuffer, sampler.output);
			duration = System.Math.max(duration, times[times.length - 1]);
			channels.push({ nodeIndex: channel.target.node, path: channel.target.path, times: times, values: values, isStep: sampler.interpolation === "STEP", isCubicSpline: sampler.interpolation === "CUBICSPLINE" });
		}
		const extras = animation.extras !== undefined && animation.extras !== null ? animation.extras : {};
		animations[animation.name] = { duration: duration, channels: channels, extras: extras };
	}
	return { joints: skin.joints, inverseBindMatrices: inverseBindMatrices, nodes: nodes, animations: animations };
}

//==============================================================================
// GLB 의 덩어리 읽기. ({ json, binaryBuffer })
//==============================================================================
/**
 * @param { ArrayBuffer } arrayBuffer - GLB 파일 전체.
 * @returns { object } { json, binaryBuffer } 풀어 읽은 JSON 과 바이너리 덩어리.
 */
function readGlbChunks(arrayBuffer) {
	const dataView = new System.DataView(arrayBuffer);
	if (dataView.getUint32(0, true) !== GLB_MAGIC) {
		throw new System.Error("GLB 가 아닙니다.");
	}
	let json = null;
	let binaryBuffer = null;
	let chunkOffset = 12;
	while (chunkOffset < arrayBuffer.byteLength) {
		const chunkLength = dataView.getUint32(chunkOffset, true);
		const chunkType = dataView.getUint32(chunkOffset + 4, true);
		const chunkStart = chunkOffset + 8;
		if (chunkType === CHUNK_TYPE_JSON) {
			const jsonBytes = new System.Uint8Array(arrayBuffer, chunkStart, chunkLength);
			const jsonText = new System.TextDecoder().decode(jsonBytes);
			json = System.JSON.parse(jsonText);
		}
		else if (chunkType === CHUNK_TYPE_BINARY) {
			binaryBuffer = arrayBuffer.slice(chunkStart, chunkStart + chunkLength);
		}
		chunkOffset = chunkStart + chunkLength;
	}
	if (json === null || binaryBuffer === null) {
		throw new System.Error("GLB 의 덩어리가 모자랍니다.");
	}
	checkRequiredExtensions(json);
	checkGltfModel(json);
	return { json: json, binaryBuffer: binaryBuffer };
}

//==============================================================================
// 장면의 메시 노드를 차례로 돌기. (노드마다 부모까지 곱한 행렬, 부품 노드와 함께 visitEvent(node, matrix, partNode) 를 부름)
//   - 부품 노드는 자신부터 위로 올라가 처음 만나는 이름 있는 노드이다. (이름 있는 조상이 없으면 메시 노드 자신)
//     이름 없는 메시 노드는 이름 있는 부모 노드의 부품에 든다. (KHR_mesh_quantization 의 되풀이 변환을 맡는 잎 노드처럼)
//==============================================================================
/**
 * @param { object } json - glTF 의 JSON 덩어리.
 * @param { Function } visitEvent - (node, matrix, partNode) => void. 메시가 있는 노드마다 부른다.
 */
function visitMeshNodes(json, visitEvent) {
	const sceneIndex = json.scene !== undefined ? json.scene : 0;
	const rootNodes = json.scenes !== undefined && json.scenes[sceneIndex] !== undefined ? json.scenes[sceneIndex].nodes : json.nodes.map((node, nodeIndex) => {
		return nodeIndex;
	});
	const visit = (nodeIndex, parentMatrix, parentPartNode) => {
		const node = json.nodes[nodeIndex];
		const matrix = parentMatrix.clone();
		const nodeMatrix = readNodeMatrix(node);
		matrix.multiply(nodeMatrix);
		const isNamed = typeof node.name === "string" && node.name !== "";
		const namedNode = isNamed ? node : parentPartNode;
		if (node.mesh !== undefined) {
			const partNode = namedNode !== null ? namedNode : node;
			visitEvent(node, matrix, partNode);
		}
		if (System.Array.isArray(node.children)) {
			for (const childIndex of node.children) {
				visit(childIndex, matrix, namedNode);
			}
		}
	};
	for (const nodeIndex of rootNodes) {
		visit(nodeIndex, Matrix4.createIdentity(), null);
	}
}

//==============================================================================
// GLB 하나를 꼭짓점 배열로. (MeshBuilder.readArrays 의 꼴, 뼈대가 있으면 skeleton 도)
//==============================================================================
/**
 * @param { ArrayBuffer } arrayBuffer - GLB 파일 전체.
 * @param { object | null } [outlineOptions] { width, partWidths, addedParts, innerParts, innerOverParts, innerWidth, outlineWidthFromVertexColor, outlineDepthFromVertexColor, outlineDepthScale } 주면 GLB 의 바깥선 껍데기 대신 ".outline" 짝이 있는 노드의 몸으로 껍데기를 새로 짓는다. (모형 좌표의 굵기, partWidths 는 노드 이름마다, addedParts 는 짝이 없어도 껍데기를 지을 노드 이름)
 *   width 가 0 이면 껍데기를 하나도 짓지 않는다. (GLB 의 껍데기도 담지 않음)
 *   innerParts(노드 이름들)는 innerWidth 가 0 보다 크면 그 굵기의 껍데기를 하나 더 지어 바깥선 껍데기 끝에 담고, 그 자리를 innerOutlineRanges({ start, count } 들)로 돌려준다. (몸을 그린 뒤 그 부위를 둘레의 가는 선과 함께 한 번 더 그림)
 *   innerParts 와 그 위에 얹힌 innerOverParts(노드 이름들, 유리 위의 빛 반사 등)의 몸이 든 자리는 GLB 의 노드 차례대로 innerBodyRanges 로 돌려준다. (innerParts 가 없으면 빔)
 *   outlineWidthFromVertexColor (기본 false) 가 참이면 새로 짓는 껍데기(안쪽 껍데기도)의 굵기에 꼭짓점마다 COLOR_0 의 알파를 곱한다. (알파 0 은 선 없음, 1 은 width 그대로, COLOR_0 이 없거나 RGB 뿐이면 그대로)
 *   lilToon 의 RGBA -> Normal & Width 의 A, 길티기어 Xrd 와 붕괴3rd 의 꼭짓점 색 바깥선 굵기와 같은 뜻이다. 짓기 때 곱하니 셰이더 비용이 없다. GLB 에 미리 그린 껍데기(재질 extras.outline)는 이미 부풀린 것이라 그대로 둔다.
 *   outlineDepthFromVertexColor (ToonVertexColorChannel 의 "r", "g", "b", 기본 null) 를 주면 새로 짓는 껍데기의 점마다 COLOR_0 의 그 채널 x outlineDepthScale (기본 1) 을 깊이 밀기(월드 길이, outlineDepthData)로 담는다. (COLOR_0 이 없는 프리미티브는 0, 툰 렌더러의 outlineVertexDepthScale 이 곱해 밀어 안쪽 선을 몸 뒤로 묻는다)
 *   새로 짓는 껍데기는 점마다 재질 색과 TEXCOORD_0 을 outlineColorData, outlineUvData 로 담는다. (툰 렌더러의 outlineBaseColorBlend, outlineWidthTexture, outlineColorTexture)
 * @param { string } [colorSpace] - 색 공간. (ColorSpace, 기본은 엔진의 색 공간, 그릴 ToonRenderer 의 getColorSpace 와 같은 값. 선형 baseColorFactor 를 꼭짓점 sRGB 색으로 바꾸는 곡선을 고른다)
 * @param { object | null } [readOptions] - 읽기 꼴. ({ vertexColorUsage, isMaterialFollowed, isMtoonFollowed }, 기본 null 이면 지금까지와 같은 배열)
 *   vertexColorUsage (ToonVertexColorUsage.color 기본, detail, baseColor) 가 detail 이면 COLOR_0 의 RGBA 를 꼭짓점 무늬 칸에 담는다. (툰 렌더러의 꼭짓점 그늘 채널이 읽는다, ToonVertexColorUsage 머리말) baseColor 면 COLOR_0 의 RGB 를 바탕색에 곱해 꼭짓점 몸 색으로 담는다.
 *   isMaterialFollowed (기본 false) 가 true 면 glTF 재질의 doubleSided, alphaMode, alphaCutoff, 바탕색의 알파와 COLOR_0 을 따른다. (공통 길로 그린 스킨 모형의 재질과 같은 뜻, glTF 2.0)
 *   재질 범위마다 drawOptions 를 담는다. ({ indexStart, indexCount, hasOutline: false, cullMode } 와 쓰는 것만 isAlphaIgnored, alphaCutoff, alpha, blendMode) 그대로 ToonRenderer.drawMesh 나 DrawQueue3D.addMesh 의 그리기 꼴로 준다.
 *   바탕 텍스처는 따로 올려 baseColorTexture 로 더한다. (baseColorImage 가 가리키는 그림) 바깥선 껍데기는 재질마다 나뉘지 않아 꺼 두니 drawMeshOutline 이나 isBodyDrawn: false, castsShadow: false 로 한 번 따로 그린다.
 *   COLOR_0 의 RGB 는 0 ~ 1 로 잘라 바탕색에 곱한다. (vertexColorUsage 가 detail 이면 곱하지 않는다) COLOR_0 의 알파는 툰이 읽지 않아 MASK 와 BLEND 에 들지 않는다. (툰으로 그린 스킨 모형과 같다)
 *   음수 크기의 노드는 감기를 뒤집어 담아 앞면이 보인다.
 *   isMtoonFollowed (기본 false) 가 true 면 isMaterialFollowed 도 켠 것이고, VRM 의 툰 재질(1.0 의 VRMC_materials_mtoon, 0.x 의 VRM/MToon)을 툰 그리기 꼴로 옮긴다. 확장이 없는 재질은 isMaterialFollowed 와 같다.
 *   재질 범위마다 mtoon 에 서술(칸 이름은 명세와 같다, MToon 이 아니면 null)을 담고, drawOptions 에 shadeOffset, emissiveColor, depthWrite, renderQueue, outlineColor 같은 칸을 더한다. 옮기지 못하는 칸의 이름은 mtoon.unsupportedList 다.
 *   그늘 색과 띠, 림, 매트캡, 바탕빛 고르기는 텍스처와 빛 묶음으로 옮겨진다. 그것까지 담은 그리기 꼴은 MtoonMaterialSet.load 가 짓는다.
 *   바깥선이 있는 MToon 은 재질의 굵기로 제 껍데기를 지어 drawOptions 의 outlineIndexStart, outlineIndexCount 로 그 자리만 그린다. (outlineOptions 의 width 가 0 이면 짓지 않는다, outlineOptions 로 짓는 노드 껍데기에는 들지 않는다)
 * @returns { object } MeshBuilder.readArrays 의 꼴과 skeleton (없으면 null), innerOutlineRanges, innerBodyRanges. (ToonRenderer.createMesh 에 넘긴다)
 * @example <caption>재질 범위마다 따로 칠하기</caption>
 * import { ToonRenderer, readGlbArrays, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const arrayBuffer = await (await fetch("examples/ancientmountain/assets/mannequin_female.glb")).arrayBuffer();
 * const arrays = readGlbArrays(arrayBuffer, { width: 1.5, partWidths: { Mannequin_F: 0.8 }, addedParts: ["Mannequin_F"] });
 * const mesh = renderer.createMesh(arrays);
 * const modelMatrix = Matrix4.createIdentity();
 * const camera = new Camera3D();
 * camera.setPerspective(0.8, 0.1, 100);
 * camera.lookAt(Vector3.create(0, 1.5, 4), Vector3.create(0, 1, 0), Vector3.create(0, 1, 0));
 * renderer.beginFrameWithCamera(camera);
 * for (const materialRange of arrays.materialRanges) {
 * 	const tintColor = materialRange.name === "M_Joints.001" ? [1, 0.4, 0.3, 1] : [1, 1, 1, 1];
 * 	renderer.drawMesh(mesh, modelMatrix, { indexStart: materialRange.indexStart, indexCount: materialRange.indexCount, tintColor: tintColor, hasOutline: false });
 * }
 * renderer.drawMeshOutline(mesh, modelMatrix);
 * renderer.endFrame();
 * @example <caption>파일의 양면, 알파 문턱, 비침을 따라 ToonRenderer 로 바로 그리기</caption>
 * import { ToonRenderer, readGlbArrays, readGlbImages, decodeGlbImage, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const arrayBuffer = await (await fetch("examples/ancientmountain/assets/mannequin_female.glb")).arrayBuffer();
 * const arrays = readGlbArrays(arrayBuffer, null, renderer.getColorSpace(), { isMaterialFollowed: true });
 * const mesh = renderer.createMesh(arrays);
 * const textures = await Promise.all(readGlbImages(arrayBuffer).map(async (image) => image.data.length > 0 ? renderer.createTexture(await decodeGlbImage(image)) : null));
 * const camera = new Camera3D();
 * camera.setPerspective(0.8, 0.1, 100);
 * camera.lookAt(Vector3.create(0, 1.5, 4), Vector3.create(0, 1, 0), Vector3.create(0, 1, 0));
 * // Opaque ranges first, blended ranges last.
 * const isBlended = (materialRange) => materialRange.drawOptions.blendMode !== undefined;
 * const materialRanges = arrays.materialRanges.filter((materialRange) => !isBlended(materialRange)).concat(arrays.materialRanges.filter(isBlended));
 * renderer.beginFrameWithCamera(camera);
 * for (const materialRange of materialRanges) {
 * 	renderer.drawMesh(mesh, Matrix4.createIdentity(), { ...materialRange.drawOptions, baseColorTexture: materialRange.baseColorImage >= 0 ? textures[materialRange.baseColorImage] : null });
 * }
 * renderer.endFrame();
 * @example <caption>같은 꼴을 DrawQueue3D 에 담아 그림자와 바깥선까지 그리기</caption>
 * import { ToonRenderer, DrawQueue3D, ShadowMap, readGlbArrays, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const arrayBuffer = await (await fetch("examples/ancientmountain/assets/mannequin_female.glb")).arrayBuffer();
 * const arrays = readGlbArrays(arrayBuffer, { width: 0.02, addedParts: ["Mannequin_F"] }, renderer.getColorSpace(), { isMaterialFollowed: true });
 * const mesh = renderer.createMesh(arrays);
 * const shadowMap = new ShadowMap(webGL2RenderingContext, 1024);
 * shadowMap.updateLightMatrix(Vector3.create(0, 1, 0), Vector3.create(-0.4, -1, -0.3), 3, 0.5, 20);
 * const camera = new Camera3D();
 * camera.setPerspective(0.8, 0.1, 100);
 * camera.lookAt(Vector3.create(0, 1.5, 4), Vector3.create(0, 1, 0), Vector3.create(0, 1, 0));
 * const queue = new DrawQueue3D();
 * const modelMatrix = Matrix4.createIdentity();
 * for (const materialRange of arrays.materialRanges) {
 * 	queue.addMesh(mesh, modelMatrix, materialRange.drawOptions);
 * }
 * queue.addMesh(mesh, modelMatrix, { isBodyDrawn: false, castsShadow: false });
 * queue.drawShadows(renderer, shadowMap);
 * renderer.setShadow(shadowMap);
 * queue.draw(renderer, camera);
 */
export function readGlbArrays(arrayBuffer, outlineOptions = null, colorSpace = readEngineColorSpace(), readOptions = null) {
	const vertexColorSpace = readColorSpace(colorSpace);
	const vertexColorUsage = readVertexColorUsage(readOptions);
	const isMtoonFollowed = readIsMtoonFollowed(readOptions);
	const isMaterialFollowed = isMtoonFollowed || (readOptions !== null && readOptions !== undefined && readOptions.isMaterialFollowed === true);
	const chunks = readGlbChunks(arrayBuffer);
	const json = chunks.json;
	const mtoonOptions = isMtoonFollowed ? prepareMtoonRead(json, outlineOptions) : null;
	const binaryBuffer = chunks.binaryBuffer;
	const builder = new MeshBuilder();
	const isOutlineRebuilt = outlineOptions !== null;
	const nodeNames = readNodeNames(json);
	const innerParts = isOutlineRebuilt && outlineOptions.innerParts !== undefined ? outlineOptions.innerParts : [];
	const innerOverParts = isOutlineRebuilt && outlineOptions.innerOverParts !== undefined ? outlineOptions.innerOverParts : [];
	const isWidthFromVertexColor = isOutlineRebuilt && outlineOptions.outlineWidthFromVertexColor === true;
	const shellReadOptions = isOutlineRebuilt ? { colorSpace: vertexColorSpace, depthChannel: outlineOptions.outlineDepthFromVertexColor, depthScale: outlineOptions.outlineDepthScale, isMaterialFollowed: isMaterialFollowed } : {};
	const innerNodes = [];
	const innerBodyRanges = [];
	visitMeshNodes(json, (node, matrix, partNode) => {
		const bodyStart = builder.getIndexCount();
		for (const primitive of json.meshes[node.mesh].primitives) {
			addPrimitive(builder, json, binaryBuffer, node, primitive, matrix, isOutlineRebuilt, partNode, vertexColorSpace, vertexColorUsage, isMaterialFollowed, mtoonOptions);
		}
		if (!isOutlineRebuilt) {
			return;
		}
		const outlineWidth = readRebuiltOutlineWidth(partNode, nodeNames, outlineOptions);
		if (outlineWidth !== null) {
			const nodeShellOptions = isMtoonFollowed ? System.Object.assign({ primitives: readUnfollowedPrimitives(json, node) }, shellReadOptions) : shellReadOptions;
			addRebuiltOutline(builder, json, binaryBuffer, node, matrix, outlineWidth, isWidthFromVertexColor, nodeShellOptions);
		}
		const nodeName = typeof partNode.name === "string" ? partNode.name : "";
		if (innerParts.includes(nodeName)) {
			innerNodes.push({ node: node, matrix: matrix });
		}
		const bodyCount = builder.getIndexCount() - bodyStart;
		const isInnerBody = innerParts.includes(nodeName) || innerOverParts.includes(nodeName);
		if (isInnerBody && bodyCount > 0) {
			innerBodyRanges.push({ start: bodyStart, count: bodyCount });
		}
	});
	const innerOutlineRanges = [];
	const innerWidth = isOutlineRebuilt && outlineOptions.innerWidth !== undefined ? outlineOptions.innerWidth : 0;
	for (const innerNode of innerNodes) {
		if (innerWidth <= 0) {
			break;
		}
		const innerStart = builder.getOutlineIndexCount();
		addRebuiltOutline(builder, json, binaryBuffer, innerNode.node, innerNode.matrix, innerWidth, isWidthFromVertexColor, shellReadOptions);
		const innerCount = builder.getOutlineIndexCount() - innerStart;
		if (innerCount > 0) {
			innerOutlineRanges.push({ start: innerStart, count: innerCount });
		}
	}
	const arrays = builder.readArrays();
	arrays.skeleton = readSkeleton(json, binaryBuffer);
	arrays.innerOutlineRanges = innerOutlineRanges;
	arrays.innerBodyRanges = innerNodes.length > 0 ? innerBodyRanges : [];
	return arrays;
}

//==============================================================================
// GLB 에 든 그림들. ([{ name, mimeType, data: Uint8Array }], images 의 차례, 재질 범위의 baseColorImage, emissiveImage 가 가리킴)
//   - 바이너리 덩어리의 bufferView 로 담긴 그림만 읽는다. (바깥 파일 uri 는 data 가 빈 배열)
//   - 텍스처로 쓰려면 decodeGlbImage 로 풀어 ToonRenderer.createTexture 에 넘긴다.
//==============================================================================
/**
 * @param { ArrayBuffer } arrayBuffer - GLB 파일 전체.
 * @returns { Array<object> } [{ name, mimeType, data: Uint8Array }] images 차례의 그림.
 * @example <caption>재질의 바탕 그림을 텍스처로 올려 그리기</caption>
 * import { ToonRenderer, readGlbArrays, readGlbImages, decodeGlbImage, Matrix4 } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const arrayBuffer = await (await fetch("examples/ancientmountain/assets/mannequin_female.glb")).arrayBuffer();
 * const arrays = readGlbArrays(arrayBuffer);
 * const mesh = renderer.createMesh(arrays);
 * const images = readGlbImages(arrayBuffer);
 * const textures = await Promise.all(images.map(async (image) => image.data.length > 0 ? renderer.createTexture(await decodeGlbImage(image)) : null));
 * const texturedRange = arrays.materialRanges.find((materialRange) => materialRange.hasUv && materialRange.baseColorImage >= 0);
 * if (texturedRange !== undefined) {
 * 	renderer.drawMesh(mesh, Matrix4.createIdentity(), { indexStart: texturedRange.indexStart, indexCount: texturedRange.indexCount, baseColorTexture: textures[texturedRange.baseColorImage] });
 * }
 */
export function readGlbImages(arrayBuffer) {
	const chunks = readGlbChunks(arrayBuffer);
	const json = chunks.json;
	const images = System.Array.isArray(json.images) ? json.images : [];
	return images.map((image) => {
		const name = typeof image.name === "string" ? image.name : "";
		const mimeType = typeof image.mimeType === "string" ? image.mimeType : "";
		if (typeof image.bufferView !== "number") {
			return { name: name, mimeType: mimeType, data: new System.Uint8Array(0) };
		}
		const bufferView = json.bufferViews[image.bufferView];
		const byteOffset = bufferView.byteOffset !== undefined ? bufferView.byteOffset : 0;
		return { name: name, mimeType: mimeType, data: new System.Uint8Array(chunks.binaryBuffer.slice(byteOffset, byteOffset + bufferView.byteLength)) };
	});
}

//==============================================================================
// readGlbImages 의 그림 하나를 풀기. (ImageBitmap, 알파를 미리 곱하지 않고 색 공간을 바꾸지 않음)
//==============================================================================
/**
 * @param { object } image { mimeType, data }
 * @returns { Promise<ImageBitmap | HTMLImageElement> } 풀어 낸 그림. (ToonRenderer.createTexture 에 넘긴다, 사파리에서 알파가 있는 그림은 색이 뭉개지지 않게 그림 요소다)
 * @example <caption>첫 그림 하나를 풀어 텍스처로</caption>
 * import { ToonRenderer, readGlbImages, decodeGlbImage } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const arrayBuffer = await (await fetch("examples/ancientmountain/assets/mannequin_female.glb")).arrayBuffer();
 * const images = readGlbImages(arrayBuffer);
 * if (images.length > 0 && images[0].data.length > 0) {
 * 	const imageBitmap = await decodeGlbImage(images[0]);
 * 	const texture = renderer.createTexture(imageBitmap, { isRepeated: false });
 * }
 */
export function decodeGlbImage(image) {
	const blob = new System.Blob([image.data], { type: image.mimeType });
	return decodeStraightImage(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none" });
}

//==============================================================================
// GLB 하나를 노드 이름마다의 꼭짓점 배열로. ({ 이름: MeshBuilder.readArrays 의 꼴 }, 뼈대는 읽지 않음)
//   - 이름 끝의 ".outline" 노드(바깥선 껍데기)는 그 앞 이름의 노드에 함께 담는다. (crystal1 과 crystal1.outline 은 crystal1 하나)
//   - 부품마다 그 노드의 extras 를 extras 로 담는다. (없으면 빈 것)
//   - 부품마다 비치는 재질(alphaMode BLEND)의 가장 작은 불투명도를 alpha 로 담는다. (없으면 1)
//==============================================================================
/**
 * @param { ArrayBuffer } arrayBuffer - GLB 파일 전체.
 * @param { object | null } [outlineOptions] readGlbArrays 와 같음. (outlineWidthFromVertexColor, outlineDepthFromVertexColor, outlineDepthScale 도 같다)
 * @param { string } [colorSpace] - 색 공간. (readGlbArrays 와 같음, 기본은 엔진의 색 공간)
 * @param { object | null } [readOptions] - 읽기 꼴. (readGlbArrays 와 같음, { vertexColorUsage, isMaterialFollowed, isMtoonFollowed })
 * @returns { object } { 노드 이름: MeshBuilder.readArrays 의 꼴과 extras, alpha } 부품마다의 배열.
 * @example <caption>부품마다 메시를 따로 올려 하나만 숨기기</caption>
 * import { ToonRenderer, readGlbNodeArrays, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const arrayBuffer = await (await fetch("examples/ancientmountain/assets/mannequin_female.glb")).arrayBuffer();
 * const partArrays = readGlbNodeArrays(arrayBuffer, { width: 1.5, addedParts: ["Mannequin_F"] });
 * const parts = Object.entries(partArrays).map(([partName, arrays]) => {
 * 	return { name: partName, mesh: renderer.createMesh(arrays), pivot: arrays.extras.pivot, alpha: arrays.alpha };
 * });
 * const camera = new Camera3D();
 * camera.setPerspective(0.8, 0.1, 100);
 * camera.lookAt(Vector3.create(0, 1.5, 4), Vector3.create(0, 1, 0), Vector3.create(0, 1, 0));
 * renderer.beginFrameWithCamera(camera);
 * for (const part of parts) {
 * 	if (part.name === "Mannequin_F") {
 * 		continue;
 * 	}
 * 	const modelMatrix = Matrix4.createScale(0.01, 0.01, 0.01);
 * 	if (Array.isArray(part.pivot)) {
 * 		modelMatrix.multiply(Matrix4.createTranslation(part.pivot[0], part.pivot[1], part.pivot[2]));
 * 	}
 * 	renderer.drawMesh(part.mesh, modelMatrix);
 * }
 * renderer.endFrame();
 */
export function readGlbNodeArrays(arrayBuffer, outlineOptions = null, colorSpace = readEngineColorSpace(), readOptions = null) {
	const vertexColorSpace = readColorSpace(colorSpace);
	const vertexColorUsage = readVertexColorUsage(readOptions);
	const isMtoonFollowed = readIsMtoonFollowed(readOptions);
	const isMaterialFollowed = isMtoonFollowed || (readOptions !== null && readOptions !== undefined && readOptions.isMaterialFollowed === true);
	const chunks = readGlbChunks(arrayBuffer);
	const json = chunks.json;
	const mtoonOptions = isMtoonFollowed ? prepareMtoonRead(json, outlineOptions) : null;
	const binaryBuffer = chunks.binaryBuffer;
	const builders = {};
	const partExtras = {};
	const partAlphas = {};
	const isOutlineRebuilt = outlineOptions !== null;
	const isWidthFromVertexColor = isOutlineRebuilt && outlineOptions.outlineWidthFromVertexColor === true;
	const shellReadOptions = isOutlineRebuilt ? { colorSpace: vertexColorSpace, depthChannel: outlineOptions.outlineDepthFromVertexColor, depthScale: outlineOptions.outlineDepthScale, isMaterialFollowed: isMaterialFollowed } : {};
	const nodeNames = readNodeNames(json);
	visitMeshNodes(json, (node, matrix, partNode) => {
		const nodeName = typeof partNode.name === "string" ? partNode.name : "";
		const partName = nodeName.endsWith(OUTLINE_NODE_SUFFIX) ? nodeName.slice(0, nodeName.length - OUTLINE_NODE_SUFFIX.length) : nodeName;
		if (builders[partName] === undefined) {
			builders[partName] = new MeshBuilder();
		}
		if (partName === nodeName && partNode.extras !== undefined && partNode.extras !== null) {
			partExtras[partName] = partNode.extras;
		}
		for (const primitive of json.meshes[node.mesh].primitives) {
			addPrimitive(builders[partName], json, binaryBuffer, node, primitive, matrix, isOutlineRebuilt, partNode, vertexColorSpace, vertexColorUsage, isMaterialFollowed, mtoonOptions);
			const material = primitive.material !== undefined && json.materials !== undefined ? json.materials[primitive.material] : {};
			if (material.alphaMode === "BLEND") {
				const pbrMetallicRoughness = material.pbrMetallicRoughness !== undefined ? material.pbrMetallicRoughness : {};
				const baseColor = pbrMetallicRoughness.baseColorFactor !== undefined ? pbrMetallicRoughness.baseColorFactor : [1, 1, 1, 1];
				const previousAlpha = partAlphas[partName] !== undefined ? partAlphas[partName] : 1;
				partAlphas[partName] = System.Math.min(previousAlpha, baseColor[3]);
			}
		}
		if (!isOutlineRebuilt) {
			return;
		}
		const outlineWidth = readRebuiltOutlineWidth(partNode, nodeNames, outlineOptions);
		if (outlineWidth !== null) {
			const nodeShellOptions = isMtoonFollowed ? System.Object.assign({ primitives: readUnfollowedPrimitives(json, node) }, shellReadOptions) : shellReadOptions;
			addRebuiltOutline(builders[partName], json, binaryBuffer, node, matrix, outlineWidth, isWidthFromVertexColor, nodeShellOptions);
		}
	});
	const partArrays = {};
	for (const [partName, builder] of System.Object.entries(builders)) {
		const arrays = builder.readArrays();
		arrays.extras = partExtras[partName] !== undefined ? partExtras[partName] : {};
		arrays.alpha = partAlphas[partName] !== undefined ? partAlphas[partName] : 1;
		partArrays[partName] = arrays;
	}
	return partArrays;
}

//==============================================================================
// GLB 의 메시 노드마다의 extras, 가운데, 따르는 본. ({ 이름: { extras, center, jointIndex } }, 이름 끝이 ".outline" 인 노드와 바깥선 재질은 뺌, 이름 없는 메시 노드는 이름 있는 부모 부품에 모음)
//   - readGlbArrays 로 한 덩이에 읽은 뼈대 모형에서 노드 extras(body 의 height 등)와 부품의 자리(헬멧 불 등)를 따로 읽을 때 쓴다.
//   - center 는 꼭짓점이 놓인 범위의 가운데이다. (모형 좌표, 뼈대로 움직이는 노드는 쉬는 자세의 자리, 꼭짓점이 없으면 원점)
//   - jointIndex 는 그 노드의 꼭짓점이 가장 무겁게 딸린 본의 skin 안 차례이다. (writeSkinPose 가 쓴 본 행렬의 차례, 뼈대가 없으면 -1)
//     자세를 세운 뒤의 자리는 그 본 행렬로 center 를 옮긴 것이다.
//==============================================================================
/**
 * @param { ArrayBuffer } arrayBuffer - GLB 파일 전체.
 * @returns { object } { 노드 이름: { extras, center [x, y, z], jointIndex } } 메시 노드마다의 정보.
 * @example <caption>걷는 모형의 몸 부품 자리 읽기</caption>
 * import { readGlbArrays, readGlbNodeInfos, writeSkinPose, Matrix4 } from "./vanilla.js";
 * const arrayBuffer = await (await fetch("examples/ancientmountain/assets/mannequin_female.glb")).arrayBuffer();
 * const skeleton = readGlbArrays(arrayBuffer).skeleton;
 * const bodyInfo = readGlbNodeInfos(arrayBuffer)["Mannequin_F"];
 * if (skeleton !== null && bodyInfo !== undefined && bodyInfo.jointIndex >= 0) {
 * 	const jointMatrices = new Float32Array(skeleton.joints.length * 16);
 * 	writeSkinPose(skeleton, "Walk", 0.25, jointMatrices);
 * 	const jointMatrix = Matrix4.createIdentity();
 * 	jointMatrix.getElements().set(jointMatrices.subarray(bodyInfo.jointIndex * 16, bodyInfo.jointIndex * 16 + 16));
 * 	const bodyPosition = jointMatrix.transformPoint(bodyInfo.center[0], bodyInfo.center[1], bodyInfo.center[2]);
 * }
 */
export function readGlbNodeInfos(arrayBuffer) {
	const chunks = readGlbChunks(arrayBuffer);
	const json = chunks.json;
	const binaryBuffer = chunks.binaryBuffer;
	const partBounds = new System.Map();
	visitMeshNodes(json, (node, matrix, partNode) => {
		const nodeName = typeof partNode.name === "string" ? partNode.name : "";
		if (nodeName.endsWith(OUTLINE_NODE_SUFFIX)) {
			return;
		}
		if (!partBounds.has(nodeName)) {
			partBounds.set(nodeName, { partNode: partNode, minimum: [System.Infinity, System.Infinity, System.Infinity], maximum: [-System.Infinity, -System.Infinity, -System.Infinity], jointWeights: new System.Map() });
		}
		const bounds = partBounds.get(nodeName);
		const minimum = bounds.minimum;
		const maximum = bounds.maximum;
		const jointWeights = bounds.jointWeights;
		for (const primitive of json.meshes[node.mesh].primitives) {
			const attributes = primitive.attributes;
			if (attributes.POSITION === undefined) {
				continue;
			}
			const material = primitive.material !== undefined && json.materials !== undefined ? json.materials[primitive.material] : {};
			const materialExtras = material.extras !== undefined ? material.extras : {};
			if (materialExtras.outline === true) {
				continue;
			}
			const isSkinned = node.skin !== undefined && attributes.JOINTS_0 !== undefined && attributes.WEIGHTS_0 !== undefined;
			const positions = readFloatAccessor(json, binaryBuffer, attributes.POSITION);
			for (let offset = 0; offset + 3 <= positions.length; offset += 3) {
				let point = [positions[offset], positions[offset + 1], positions[offset + 2]];
				if (!isSkinned) {
					const transformedPoint = matrix.transformPoint(point[0], point[1], point[2]);
					point = [transformedPoint.x, transformedPoint.y, transformedPoint.z];
				}
				for (let axis = 0; axis < 3; ++axis) {
					minimum[axis] = System.Math.min(minimum[axis], point[axis]);
					maximum[axis] = System.Math.max(maximum[axis], point[axis]);
				}
			}
			if (isSkinned) {
				const joints = readAccessor(json, binaryBuffer, attributes.JOINTS_0);
				const weights = readWeightAccessor(json, binaryBuffer, attributes.WEIGHTS_0);
				for (let valueIndex = 0; valueIndex < joints.length; ++valueIndex) {
					const jointIndex = joints[valueIndex];
					const previousWeight = jointWeights.has(jointIndex) ? jointWeights.get(jointIndex) : 0;
					jointWeights.set(jointIndex, previousWeight + weights[valueIndex]);
				}
			}
		}
	});
	const nodeInfos = {};
	for (const [nodeName, bounds] of partBounds) {
		const minimum = bounds.minimum;
		const maximum = bounds.maximum;
		let center = [0, 0, 0];
		if (minimum[0] <= maximum[0]) {
			center = [(minimum[0] + maximum[0]) / 2, (minimum[1] + maximum[1]) / 2, (minimum[2] + maximum[2]) / 2];
		}
		let heaviestJointIndex = -1;
		let heaviestWeight = 0;
		for (const [jointIndex, weight] of bounds.jointWeights) {
			if (weight > heaviestWeight) {
				heaviestJointIndex = jointIndex;
				heaviestWeight = weight;
			}
		}
		const partNode = bounds.partNode;
		const extras = partNode.extras !== undefined && partNode.extras !== null ? partNode.extras : {};
		nodeInfos[nodeName] = { extras: extras, center: center, jointIndex: heaviestJointIndex };
	}
	return nodeInfos;
}

//==============================================================================
// 움직임의 한 갈래를 그 시각에서 읽기. (LINEAR 는 사이를 섞고 돌림은 사원수를 정규화해 섞음, STEP 은 앞 키, CUBICSPLINE 은 접선을 쓰는 에르미트)
//==============================================================================
/**
 * @param { object } channel { times, values, path, isStep, isCubicSpline }
 * @param { number } time - 움직임 안의 시각. (초)
 * @returns { Array<number> } 그 시각의 값. (돌림은 사원수 4, 자리와 크기는 3)
 */
function sampleChannel(channel, time) {
	const times = channel.times;
	const componentCount = channel.path === "rotation" ? 4 : 3;
	const values = channel.values;
	// CUBICSPLINE 은 키마다 들어오는 접선, 값, 나가는 접선이다. (값은 둘째 묶음)
	const keyStride = channel.isCubicSpline ? componentCount * CUBIC_SPLINE_GROUP_COUNT : componentCount;
	const valueOffset = channel.isCubicSpline ? componentCount : 0;
	if (time <= times[0] || times.length === 1) {
		return System.Array.from(values.slice(valueOffset, valueOffset + componentCount));
	}
	const lastIndex = times.length - 1;
	if (time >= times[lastIndex]) {
		return System.Array.from(values.slice(lastIndex * keyStride + valueOffset, lastIndex * keyStride + valueOffset + componentCount));
	}
	let keyIndex = 0;
	while (keyIndex < lastIndex - 1 && times[keyIndex + 1] <= time) {
		++keyIndex;
	}
	const startOffset = keyIndex * componentCount;
	const endOffset = startOffset + componentCount;
	if (channel.isStep) {
		return System.Array.from(values.slice(startOffset, endOffset));
	}
	const ratio = (time - times[keyIndex]) / (times[keyIndex + 1] - times[keyIndex]);
	const result = [];
	if (channel.isCubicSpline) {
		for (let componentIndex = 0; componentIndex < componentCount; ++componentIndex) {
			result.push(sampleCubicSpline(values, keyIndex, keyIndex + 1, componentCount, componentIndex, times[keyIndex + 1] - times[keyIndex], ratio));
		}
		const length = componentCount === 4 ? System.Math.hypot(result[0], result[1], result[2], result[3]) : 0;
		return length > 0 ? result.map((value) => value / length) : result;
	}
	// 사원수는 가까운 쪽으로 섞는다. (q 와 -q 는 같은 돌림)
	let sign = 1;
	if (componentCount === 4) {
		let dot = 0;
		for (let componentIndex = 0; componentIndex < 4; ++componentIndex) {
			dot += values[startOffset + componentIndex] * values[endOffset + componentIndex];
		}
		sign = dot < 0 ? -1 : 1;
	}
	for (let componentIndex = 0; componentIndex < componentCount; ++componentIndex) {
		const startValue = values[startOffset + componentIndex];
		const endValue = values[endOffset + componentIndex] * sign;
		result.push(startValue + (endValue - startValue) * ratio);
	}
	if (componentCount === 4) {
		const length = System.Math.hypot(result[0], result[1], result[2], result[3]);
		if (length > 0) {
			return result.map((value) => {
				return value / length;
			});
		}
	}
	return result;
}

//==============================================================================
// 움직임을 그 시각에서 읽은 노드마다의 자리, 돌림, 크기. (움직임이 없으면 쉬는 자세)
//==============================================================================
/**
 * @param { object } skeleton - readSkeleton 의 결과.
 * @param { string } animationName - 움직임 이름. (없으면 쉬는 자세)
 * @param { number } time 초. (움직임 길이로 되풀이, extras.loop 가 "once" 면 끝 시각에 묶음)
 * @param { object | null } [swingScales] 흔들림 배율. (writeSkinPose)
 * @returns { Array<object> } [{ translation, rotation, scale, matrix }]
 */
function readAnimationLocals(skeleton, animationName, time, swingScales = null) {
	const locals = skeleton.nodes.map((node) => {
		return { translation: node.translation, rotation: node.rotation, scale: node.scale, matrix: node.matrix };
	});
	const animation = skeleton.animations[animationName];
	if (animation !== undefined) {
		const isOnce = animation.extras.loop === LOOP_ONCE;
		let localTime = 0;
		if (animation.duration > 0) {
			localTime = isOnce ? System.Math.max(0, System.Math.min(animation.duration, time)) : time % animation.duration;
		}
		for (const channel of animation.channels) {
			const local = locals[channel.nodeIndex];
			if (local === undefined || local.matrix !== null) {
				continue;
			}
			const sampled = sampleChannel(channel, localTime);
			if (channel.path === "translation" || channel.path === "rotation" || channel.path === "scale") {
				local[channel.path] = sampled;
			}
		}
		// 흔들림 배율을 받은 노드는 돌림을 쉬는 자세 쪽으로 그 몫만큼만 둔다.
		const scales = swingScales !== null && swingScales[animationName] !== undefined ? swingScales[animationName] : [];
		for (const swingScale of scales) {
			const local = locals[swingScale.nodeIndex];
			if (local === undefined || local.matrix !== null) {
				continue;
			}
			const restRotation = skeleton.nodes[swingScale.nodeIndex].rotation;
			local.rotation = mixRotation(restRotation, local.rotation, swingScale.scale);
		}
	}
	return locals;
}

//==============================================================================
// 두 돌림 섞기. (가까운 쪽으로 섞어 정규화, ratio 가 1 이면 other)
//==============================================================================
/**
 * @param { Array<number> } rotation - [x, y, z, w] 앞 돌림.
 * @param { Array<number> } otherRotation - [x, y, z, w] 뒤 돌림.
 * @param { number } ratio - 섞는 몫. (0 이면 rotation, 1 이면 otherRotation)
 * @returns { Array<number> } 섞은 단위 사원수.
 */
function mixRotation(rotation, otherRotation, ratio) {
	let dot = 0;
	for (let componentIndex = 0; componentIndex < 4; ++componentIndex) {
		dot += rotation[componentIndex] * otherRotation[componentIndex];
	}
	const sign = dot < 0 ? -1 : 1;
	const mixed = rotation.map((value, componentIndex) => {
		return value + (otherRotation[componentIndex] * sign - value) * ratio;
	});
	const length = System.Math.hypot(mixed[0], mixed[1], mixed[2], mixed[3]);
	if (length <= 0) {
		return System.Array.from(rotation);
	}
	return mixed.map((value) => {
		return value / length;
	});
}

//==============================================================================
// 움직임에서 한 노드의 돌림이 쉬는 자세에서 가장 벗어난 각. (라디안, 열쇠 프레임마다 보고, 그 노드의 돌림이 없으면 0)
//==============================================================================
/**
 * @param { object } skeleton readGlbArrays 의 skeleton.
 * @param { string } animationName - 움직임 이름.
 * @param { number } nodeIndex - skeleton.nodes 의 차례.
 * @returns { number } 쉬는 자세에서 가장 벗어난 각. (라디안, 없으면 0)
 * @example <caption>꼬리가 크게 흔들리는 만큼만 줄여 자세 셈하기</caption>
 * import { readGlbArrays, readAnimationSwing, writeSkinPose } from "./vanilla.js";
 * const arrayBuffer = await (await fetch("examples/ancientmountain/assets/fox.glb")).arrayBuffer();
 * const skeleton = readGlbArrays(arrayBuffer).skeleton;
 * if (skeleton !== null) {
 * 	const tailIndex = skeleton.nodes.findIndex((node) => node.name === "b_Tail01_012");
 * 	const swing = readAnimationSwing(skeleton, "Run", tailIndex);
 * 	const swingScale = swing > 0.5 ? 0.5 / swing : 1;
 * 	const jointMatrices = new Float32Array(skeleton.joints.length * 16);
 * 	writeSkinPose(skeleton, "Run", 0.3, jointMatrices, null, { Run: [{ nodeIndex: tailIndex, scale: swingScale }] });
 * }
 */
export function readAnimationSwing(skeleton, animationName, nodeIndex) {
	const animation = skeleton.animations[animationName];
	const node = skeleton.nodes[nodeIndex];
	if (animation === undefined || node === undefined) {
		return 0;
	}
	const restRotation = node.rotation;
	let largestAngle = 0;
	for (const channel of animation.channels) {
		if (channel.nodeIndex !== nodeIndex || channel.path !== "rotation") {
			continue;
		}
		const values = channel.values;
		const keyStride = channel.isCubicSpline ? 4 * CUBIC_SPLINE_GROUP_COUNT : 4;
		for (let offset = channel.isCubicSpline ? 4 : 0; offset + 4 <= values.length; offset += keyStride) {
			let dot = 0;
			for (let componentIndex = 0; componentIndex < 4; ++componentIndex) {
				dot += values[offset + componentIndex] * restRotation[componentIndex];
			}
			const angle = 2 * System.Math.acos(System.Math.min(1, System.Math.abs(dot)));
			largestAngle = System.Math.max(largestAngle, angle);
		}
	}
	return largestAngle;
}

//==============================================================================
// 두 자세 섞기. (자리와 크기는 곧게, 돌림은 가까운 쪽으로 섞어 정규화, ratio 가 1 이면 other)
//==============================================================================
/**
 * @param { Array<object> } locals 섞은 것을 여기에 씀.
 * @param { Array<object> } otherLocals - 섞을 자세. (readAnimationLocals 의 결과)
 * @param { number } ratio - 섞는 몫. (0 ~ 1)
 */
function mixLocals(locals, otherLocals, ratio) {
	for (let nodeIndex = 0; nodeIndex < locals.length; ++nodeIndex) {
		const local = locals[nodeIndex];
		const other = otherLocals[nodeIndex];
		if (local.matrix !== null || other === undefined) {
			continue;
		}
		local.translation = local.translation.map((value, componentIndex) => {
			return value + (other.translation[componentIndex] - value) * ratio;
		});
		local.scale = local.scale.map((value, componentIndex) => {
			return value + (other.scale[componentIndex] - value) * ratio;
		});
		let dot = 0;
		for (let componentIndex = 0; componentIndex < 4; ++componentIndex) {
			dot += local.rotation[componentIndex] * other.rotation[componentIndex];
		}
		const sign = dot < 0 ? -1 : 1;
		const rotation = local.rotation.map((value, componentIndex) => {
			return value + (other.rotation[componentIndex] * sign - value) * ratio;
		});
		const length = System.Math.hypot(rotation[0], rotation[1], rotation[2], rotation[3]);
		if (length > 0) {
			local.rotation = rotation.map((value) => {
				return value / length;
			});
		}
	}
}

//==============================================================================
// 뼈 고치기의 꼴. (adjustBones 와 writeSkinPose 의 poseAdjust 표에서 고침 하나가 움직임 값에 어떻게 걸리는지)
//   - add: 움직임 위에 덧붙인다. 자리는 부모 공간에서 더하고, 돌림은 그 뼈의 공간에서 뒤에 곱하고(q x 준 돌림), 크기는 곱한다.
//   - replace: 준 값으로 바꾼다. (자리, 돌림, 크기 모두 부모 공간의 지역 값)
//==============================================================================
/**
 * @example <caption>엉덩이는 내리고 머리는 움직임 값을 버리고 정면으로 두기</caption>
 * import { readGlbArrays, writeSkinPose, BoneModifyMode } from "./vanilla.js";
 * const arrayBuffer = await (await fetch("examples/ancientmountain/assets/fox.glb")).arrayBuffer();
 * const skeleton = readGlbArrays(arrayBuffer).skeleton;
 * if (skeleton !== null) {
 * 	const jointMatrices = new Float32Array(skeleton.joints.length * 16);
 * 	writeSkinPose(skeleton, "Survey", 0.5, jointMatrices, null, null, [
 * 		{ name: "b_Hip_01", translation: [0, -2, 0], mode: BoneModifyMode.add },
 * 		{ name: "b_Head_05", rotation: [0, 0, 0, 1], mode: BoneModifyMode.replace },
 * 	]);
 * }
 */
export const BoneModifyMode = System.Object.freeze({
	add: 0, // 움직임 위에 덧붙임. (자리는 더함, 돌림은 그 뼈의 공간에서 뒤에 곱함, 크기는 곱함)
	replace: 1, // 준 값으로 바꿈. (부모 공간의 지역 값)
});

//==============================================================================
// 두 사원수 곱. (rotation x otherRotation, 뒤의 돌림을 앞 돌림의 공간에서 건다, 정규화)
//==============================================================================
/**
 * @param { Array<number> } rotation - [x, y, z, w] 앞 돌림.
 * @param { Array<number> } otherRotation - [x, y, z, w] 뒤에 곱할 돌림.
 * @returns { Array<number> } 곱한 단위 사원수.
 */
function multiplyRotation(rotation, otherRotation) {
	const [x, y, z, w] = rotation;
	const [otherX, otherY, otherZ, otherW] = otherRotation;
	const result = [
		w * otherX + x * otherW + y * otherZ - z * otherY,
		w * otherY - x * otherZ + y * otherW + z * otherX,
		w * otherZ + x * otherY - y * otherX + z * otherW,
		w * otherW - x * otherX - y * otherY - z * otherZ,
	];
	const length = System.Math.hypot(result[0], result[1], result[2], result[3]);
	if (length <= 0) {
		return System.Array.from(rotation);
	}
	return result.map((value) => {
		return value / length;
	});
}

//==============================================================================
// 섞은 자세의 뼈마다 지역 변환 고치기. (writeSkinPose 가 움직임을 읽어 섞은 뒤, 스킨 행렬을 짓기 전에 부르는 꼴, 행렬로 둔 노드는 건너뜀)
//   - modifiers 의 고침 하나: { nodeIndex 또는 name, translation, rotation, scale, mode, weight } 준 칸만 건다.
//   - 고침은 차례대로 걸린다. (같은 뼈에 둘을 주면 앞 고침 위에 뒤 고침)
//   - weight 는 고치기 앞과 뒤 사이의 몫이다. (0 이면 그대로, 1 이면 다 고침, 돌림은 가까운 쪽으로 섞어 정규화)
//==============================================================================
/**
 * @param { Array<object> } locals - 노드마다의 { translation, rotation, scale, matrix }. (writeSkinPose 의 poseAdjust 고리가 받는 것, 고친 값을 여기에 씀)
 * @param { object } skeleton readGlbArrays 의 skeleton.
 * @param { Array<object> } modifiers - [{ nodeIndex, name, translation, rotation, scale, mode, weight }] 뼈마다의 고침. (nodeIndex 가 없으면 name 으로 찾음, 못 찾으면 건너뜀, mode 는 BoneModifyMode 기본 add, weight 기본 1)
 * @example <caption>고리 안에서 표 고침과 직접 고침을 같이 쓰기</caption>
 * import { readGlbArrays, writeSkinPose, adjustBones } from "./vanilla.js";
 * const arrayBuffer = await (await fetch("examples/ancientmountain/assets/fox.glb")).arrayBuffer();
 * const skeleton = readGlbArrays(arrayBuffer).skeleton;
 * if (skeleton !== null) {
 * 	const jointMatrices = new Float32Array(skeleton.joints.length * 16);
 * 	const crouch = 0.6;
 * 	const half = crouch / 2;
 * 	writeSkinPose(skeleton, "Survey", 0, jointMatrices, null, null, (locals, poseSkeleton) => {
 * 		adjustBones(locals, poseSkeleton, [{ name: "b_Spine01_02", rotation: [Math.sin(half), 0, 0, Math.cos(half)] }]);
 * 		const tailIndex = poseSkeleton.nodes.findIndex((node) => node.name === "b_Tail01_012");
 * 		locals[tailIndex].scale[1] *= 1.2;
 * 	});
 * }
 */
export function adjustBones(locals, skeleton, modifiers) {
	let nameIndices = null;
	for (const modifier of modifiers) {
		let nodeIndex = modifier.nodeIndex !== undefined ? modifier.nodeIndex : -1;
		if (nodeIndex < 0 && modifier.name !== undefined) {
			if (nameIndices === null) {
				nameIndices = new System.Map();
				skeleton.nodes.forEach((node, index) => {
					if (!nameIndices.has(node.name)) {
						nameIndices.set(node.name, index);
					}
				});
			}
			const foundIndex = nameIndices.get(modifier.name);
			nodeIndex = foundIndex !== undefined ? foundIndex : -1;
		}
		const local = locals[nodeIndex];
		if (local === undefined || local.matrix !== null) {
			continue;
		}
		const isReplace = modifier.mode === BoneModifyMode.replace;
		const weight = modifier.weight !== undefined ? System.Math.max(0, System.Math.min(1, modifier.weight)) : 1;
		if (weight <= 0) {
			continue;
		}
		if (modifier.translation !== undefined && modifier.translation !== null) {
			const before = local.translation;
			const after = isReplace ? modifier.translation : before.map((value, componentIndex) => {
				return value + modifier.translation[componentIndex];
			});
			local.translation = mixBoneVector(before, after, weight);
		}
		if (modifier.rotation !== undefined && modifier.rotation !== null) {
			const before = local.rotation;
			const after = isReplace ? multiplyRotation([0, 0, 0, 1], modifier.rotation) : multiplyRotation(before, modifier.rotation);
			local.rotation = weight >= 1 ? after : mixRotation(before, after, weight);
		}
		if (modifier.scale !== undefined && modifier.scale !== null) {
			const before = local.scale;
			const after = isReplace ? modifier.scale : before.map((value, componentIndex) => {
				return value * modifier.scale[componentIndex];
			});
			local.scale = mixBoneVector(before, after, weight);
		}
	}
}

//==============================================================================
// 뼈대 자세 셈하기. (움직임을 그 시각에서 읽어 본마다 행렬을 target 에 16 씩 씀, 움직임이 없으면 쉬는 자세)
//   - blend 를 주면 앞 움직임의 자세를 그 무게만큼 섞는다. (움직임이 바뀔 때 잠깐)
//   - swingScales 를 주면 그 움직임의 그 노드는 돌림을 쉬는 자세 쪽으로 줄인다. (움직임을 다시 뽑지 않고 흔들림만 줄일 때, 섞는 앞 자세에도 같이)
//   - poseAdjust 를 주면 섞은 뒤, 스킨 행렬을 짓기 전에 뼈마다의 지역 변환을 고친다. (움직임에 없는 자세, 머리 돌리기, 웅크림 같은 뼈 덮어쓰기)
//     함수면 (locals, skeleton) 으로 불러 그 함수가 locals 를 고치고, 배열이면 adjustBones 의 뼈마다 고침 표로 건다. (없으면 움직임 그대로)
//==============================================================================
/**
 * @param { object } skeleton readGlbArrays 의 skeleton.
 * @param { string } animationName - 움직임 이름. (없으면 쉬는 자세)
 * @param { number } time 초. (움직임 길이로 되풀이, 한 번만 트는 움직임은 끝 시각에 묶음)
 * @param { Float32Array } target - 본마다 16 씩 쓸 곳. (skeleton.joints.length x 16 이상, ToonRenderer.drawMesh 의 jointMatrices)
 * @param { object | null } [blend] { animationName, time, weight } 섞을 앞 자세와 그 무게. (0 ~ 1)
 * @param { object | null } [swingScales] { 움직임 이름: [{ nodeIndex, scale }] } 흔들림 배율. (1 이면 그대로, 0 이면 쉬는 자세)
 * @param { function | Array<object> | null } [poseAdjust] (locals, skeleton) 로 노드마다의 { translation, rotation, scale } 을 고치는 고리, 또는 adjustBones 의 고침 표. (locals 의 배열은 이 부름만의 것이라 제자리에서 고쳐도 된다)
 * @example <caption>움직임이 바뀔 때 앞 자세를 잠깐 섞기</caption>
 * import { readGlbArrays, writeSkinPose } from "./vanilla.js";
 * const arrayBuffer = await (await fetch("examples/ancientmountain/assets/fox.glb")).arrayBuffer();
 * const skeleton = readGlbArrays(arrayBuffer).skeleton;
 * if (skeleton !== null) {
 * 	const jointMatrices = new Float32Array(skeleton.joints.length * 16);
 * 	const blendDuration = 0.2;
 * 	const timeSinceChange = 0.05;
 * 	const blend = { animationName: "Survey", time: 1.4, weight: 1 - timeSinceChange / blendDuration };
 * 	writeSkinPose(skeleton, "Run", timeSinceChange, jointMatrices, blend);
 * }
 */
export function writeSkinPose(skeleton, animationName, time, target, blend = null, swingScales = null, poseAdjust = null) {
	const locals = readAnimationLocals(skeleton, animationName, time, swingScales);
	if (blend !== null && blend.weight > 0) {
		const blendLocals = readAnimationLocals(skeleton, blend.animationName, blend.time, swingScales);
		mixLocals(locals, blendLocals, System.Math.min(1, blend.weight));
	}
	if (typeof poseAdjust === "function") {
		// 움직임이 없는 노드는 뼈대의 쉬는 자세 배열을 같이 쥐고 있어, 고리가 제자리에서 고쳐도 뼈대가 바뀌지 않게 따로 떼어 준다.
		for (const local of locals) {
			if (local.matrix === null) {
				local.translation = System.Array.from(local.translation);
				local.rotation = System.Array.from(local.rotation);
				local.scale = System.Array.from(local.scale);
			}
		}
		poseAdjust(locals, skeleton);
	}
	else if (poseAdjust !== null && poseAdjust !== undefined) {
		adjustBones(locals, skeleton, poseAdjust);
	}
	const globals = [];
	const readGlobal = (nodeIndex) => {
		if (globals[nodeIndex] !== undefined) {
			return globals[nodeIndex];
		}
		const local = locals[nodeIndex];
		let localMatrix = null;
		if (local.matrix !== null) {
			localMatrix = Matrix4.createIdentity();
			const localElements = localMatrix.getElements();
			localElements.set(local.matrix);
		}
		else {
			localMatrix = createTransformMatrix(local.translation, local.rotation, local.scale);
		}
		const parentIndex = skeleton.nodes[nodeIndex].parentIndex;
		let globalMatrix = localMatrix;
		if (parentIndex >= 0) {
			globalMatrix = readGlobal(parentIndex).clone();
			globalMatrix.multiply(localMatrix);
		}
		globals[nodeIndex] = globalMatrix;
		return globalMatrix;
	};
	const inverseBindMatrix = Matrix4.createIdentity();
	const inverseBindElements = inverseBindMatrix.getElements();
	for (let jointIndex = 0; jointIndex < skeleton.joints.length; ++jointIndex) {
		const jointMatrix = readGlobal(skeleton.joints[jointIndex]).clone();
		inverseBindElements.set(skeleton.inverseBindMatrices.subarray(jointIndex * 16, jointIndex * 16 + 16));
		jointMatrix.multiply(inverseBindMatrix);
		const jointElements = jointMatrix.getElements();
		target.set(jointElements, jointIndex * 16);
	}
}
