//==============================================================================
// 풀 메시 도우미. (풀잎 다발과 십자 판, Foliage3D 의 부분이나 보통 메시로 쓴다)
// - 뿌리가 y 0 이다. (Foliage3D 의 바람이 그 위를 눕힌다)
// - groundNormal 은 노멀을 땅 쪽(위)으로 맞추는 몫이다. 1 이면 땅과 같은 빛을 받는다.
//==============================================================================


//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Matrix4 } from "../base/matrix4.js";
import { readRandom, readSineCosine } from "./foliagedata.js";
import { MeshBuilder, readColorValues } from "./toon/meshbuilder.js";


/**
 * @example <caption>풀 한 포기 그리기</caption>
 * import { Camera3D, LitMaterial, Matrix4, ToonRenderer, Vector3, createGrassTuftArrays } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const mesh = renderer.createMesh(createGrassTuftArrays({ bladeCount: 16, height: 0.6 }));
 * const camera = new Camera3D();
 * camera.lookAt(Vector3.create(0, 0.5, 1.5), Vector3.create(0, 0.3, 0));
 * renderer.beginFrameWithCamera(camera);
 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { material: new LitMaterial({ roughnessFactor: 0.9 }) });
 * renderer.endFrame();
 */


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const TWO_PI = System.Math.PI * 2;


//==============================================================================
// 노멀을 위쪽으로 기울이기. (groundNormal 1 이면 위, 0 이면 그대로)
//==============================================================================
/**
 * @param { Array<number> } normal - 면의 노멀. (단위 길이)
 * @param { number } groundNormal - 땅 쪽으로 맞출 몫. (0 ~ 1)
 * @returns { Array<number> } 단위 노멀.
 */
function blendGroundNormal(normal, groundNormal) {
	const x = normal[0] * (1 - groundNormal);
	const y = normal[1] * (1 - groundNormal) + groundNormal;
	const z = normal[2] * (1 - groundNormal);
	const length = System.Math.sqrt(x * x + y * y + z * z);
	return length > 0.000001 ? [x / length, y / length, z / length] : [0, 1, 0];
}

//==============================================================================
// 삼각형을 앞뒤로 담기. (꼭짓점은 나눠 쓰고 번호만 두 번, 뒷면 버리기를 켠 재질로 양쪽이 같은 밝기로 보인다)
//==============================================================================
/**
 * @param { object } arrays - { positions, normals, uvs, colors, indices }.
 * @returns { object } MeshBuilder.readArrays 의 꼴.
 */
function createTwoSidedArrays(arrays) {
	const indices = arrays.indices.slice();
	for (let index = 0; index < arrays.indices.length; index += 3) {
		indices.push(arrays.indices[index], arrays.indices[index + 2], arrays.indices[index + 1]);
	}
	const builder = new MeshBuilder();
	builder.addTriangles(System.Float32Array.from(arrays.positions), System.Float32Array.from(arrays.normals), indices, Matrix4.createIdentity(), [1, 1, 1], 0, false, null, null, System.Float32Array.from(arrays.uvs));
	builder.writeVertexColors(0, System.Float32Array.from(arrays.colors));
	return builder.readArrays();
}

//==============================================================================
// 풀잎 다발의 메시 짓기. (텍스처 없이 풀잎마다 끝이 뾰족한 띠, 뿌리가 y 0)
// - 풀잎은 뿌리에서 끝으로 색이 바뀌고, 다발의 가운데에서 바깥으로 휜다. 앞뒤 어느 쪽에서도 보인다. (재질의 면 버리기는 기본인 뒷면 그대로)
// - groundNormal 이 1 이면 노멀이 모두 위라 땅과 같은 빛을 받는다. 땅의 기울기에 맞춰 심었으면(surfaceAlign) 땅의 노멀과 같다. 카드처럼 잎마다 밝기가 튀지 않는다.
// - 바깥선 껍데기는 짓지 않는다. 같은 값은 두 엔진이 같은 메시를 짓는다.
//==============================================================================
/**
 * @param { object } [options] - 다발의 값. ({ bladeCount = 12 (1 ~ 256), height = 0.5, bladeWidth = 0.03, radius = 0.15 (뿌리가 흩어지는 반지름), bend = 0.4 (끝이 바깥으로 휘는 정도, 높이의 배), segmentCount = 3 (잎 하나의 마디, 1 ~ 8), rootColor = "#3b5a24", tipColor = "#93b550", groundNormal = 0.85 (0 ~ 1), seed = 1 })
 * @returns { object } createMesh 에 줄 배열. (MeshBuilder.readArrays 의 꼴)
 * @example <caption>짧고 빽빽한 잔디와 길고 성긴 풀</caption>
 * import { createGrassTuftArrays, ToonRenderer } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const lawnMesh = renderer.createMesh(createGrassTuftArrays({ bladeCount: 24, height: 0.2, radius: 0.25 }));
 * const reedMesh = renderer.createMesh(createGrassTuftArrays({ bladeCount: 7, height: 1.2, bend: 0.25, segmentCount: 5, tipColor: "#c8b870", seed: 4 }));
 */
export function createGrassTuftArrays(options = {}) {
	const bladeCount = System.Math.max(1, System.Math.min(256, System.Math.floor(options.bladeCount !== undefined ? options.bladeCount : 12)));
	const segmentCount = System.Math.max(1, System.Math.min(8, System.Math.floor(options.segmentCount !== undefined ? options.segmentCount : 3)));
	const height = options.height !== undefined ? options.height : 0.5;
	const bladeWidth = options.bladeWidth !== undefined ? options.bladeWidth : 0.03;
	const radius = options.radius !== undefined ? options.radius : 0.15;
	const bend = options.bend !== undefined ? options.bend : 0.4;
	const rootColor = readColorValues(options.rootColor !== undefined ? options.rootColor : "#3b5a24");
	const tipColor = readColorValues(options.tipColor !== undefined ? options.tipColor : "#93b550");
	const groundNormal = System.Math.max(0, System.Math.min(1, options.groundNormal !== undefined ? options.groundNormal : 0.85));
	const seed = options.seed !== undefined ? options.seed : 1;
	const arrays = { positions: [], normals: [], uvs: [], colors: [], indices: [] };
	for (let bladeIndex = 0; bladeIndex < bladeCount; ++bladeIndex) {
		const read = (counter) => readRandom(seed, bladeIndex, counter);
		// 뿌리는 원 안에 고르게. (각도는 잎마다 한 칸씩 돌려 한쪽에 몰리지 않게)
		const rootAngle = (bladeIndex + read(0)) / bladeCount * TWO_PI;
		const [rootSine, rootCosine] = readSineCosine(rootAngle);
		const rootDistance = radius * System.Math.sqrt(read(1));
		const [leanSine, leanCosine] = readSineCosine(rootAngle + (read(2) - 0.5) * 2.4);
		const [faceSine, faceCosine] = readSineCosine(read(3) * TWO_PI);
		const bladeHeight = height * (0.6 + 0.4 * read(4));
		const lean = bladeHeight * bend * (0.4 + 0.6 * read(5));
		const halfWidth = bladeWidth * 0.5 * (0.7 + 0.3 * read(6));
		const brightness = 0.85 + 0.3 * read(7);
		const firstVertex = arrays.positions.length / 3;
		for (let segment = 0; segment <= segmentCount; ++segment) {
			const ratio = segment / segmentCount;
			const along = lean * ratio * ratio;
			const centerX = rootCosine * rootDistance + leanCosine * along;
			const centerY = bladeHeight * (ratio - 0.5 * bend * ratio * ratio * ratio);
			const centerZ = rootSine * rootDistance + leanSine * along;
			const normal = blendGroundNormal([-faceSine, 0, faceCosine], groundNormal);
			const width = halfWidth * (1 - ratio * ratio);
			for (const side of segment < segmentCount ? [-1, 1] : [0]) {
				arrays.positions.push(centerX + faceCosine * width * side, centerY, centerZ + faceSine * width * side);
				arrays.normals.push(normal[0], normal[1], normal[2]);
				arrays.uvs.push(0.5 + side * 0.5, 1 - ratio);
				for (let component = 0; component < 3; ++component) {
					arrays.colors.push(System.Math.min(1, (rootColor[component] + (tipColor[component] - rootColor[component]) * ratio) * brightness));
				}
			}
		}
		for (let segment = 0; segment < segmentCount; ++segment) {
			const lower = firstVertex + segment * 2;
			arrays.indices.push(lower, lower + 1, lower + 2);
			if (segment + 1 < segmentCount) {
				arrays.indices.push(lower + 1, lower + 3, lower + 2);
			}
		}
	}
	return createTwoSidedArrays(arrays);
}

//==============================================================================
// 엇갈린 판의 메시 짓기. (풀과 꽃 그림, 먼 나무의 그림을 붙이는 십자 판, 뿌리가 y 0)
// - 그림은 판마다 한 장이 다 들어간다. (텍스처 좌표 왼쪽 위가 0, 0) 재질에는 그림과 alphaCutoff 를 준다.
// - 판의 앞뒤가 다 보이고, groundNormal 이 1(기본)이면 노멀이 모두 위라 판마다 밝기가 갈리지 않는다.
//==============================================================================
/**
 * @param { object } [options] - 판의 값. ({ width = 1, height = 1, planeCount = 2 (1 ~ 8), segmentCount = 1 (위아래로 나눌 수, 1 ~ 16, 바람에 휘게 하려면 2 이상), color = "#ffffff", groundNormal = 1 })
 * @returns { object } createMesh 에 줄 배열. (MeshBuilder.readArrays 의 꼴)
 * @example <caption>꽃 그림을 붙인 십자 판</caption>
 * import { createCrossPlaneArrays, LitMaterial, ToonRenderer } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const flowerImage = document.createElement("canvas");
 * flowerImage.width = 64;
 * flowerImage.height = 64;
 * const context = flowerImage.getContext("2d");
 * context.fillStyle = "#d04870";
 * context.arc(32, 20, 14, 0, Math.PI * 2);
 * context.fill();
 * const material = new LitMaterial();
 * material.setBaseColorTexture(renderer.createTexture(flowerImage));
 * material.setAlphaCutoff(0.5);
 * const part = { mesh: renderer.createMesh(createCrossPlaneArrays({ width: 0.4, height: 0.5, segmentCount: 2 })), material: material };
 */
export function createCrossPlaneArrays(options = {}) {
	const planeCount = System.Math.max(1, System.Math.min(8, System.Math.floor(options.planeCount !== undefined ? options.planeCount : 2)));
	const segmentCount = System.Math.max(1, System.Math.min(16, System.Math.floor(options.segmentCount !== undefined ? options.segmentCount : 1)));
	const halfWidth = (options.width !== undefined ? options.width : 1) * 0.5;
	const height = options.height !== undefined ? options.height : 1;
	const color = readColorValues(options.color !== undefined ? options.color : "#ffffff");
	const groundNormal = System.Math.max(0, System.Math.min(1, options.groundNormal !== undefined ? options.groundNormal : 1));
	const arrays = { positions: [], normals: [], uvs: [], colors: [], indices: [] };
	for (let planeIndex = 0; planeIndex < planeCount; ++planeIndex) {
		const [sine, cosine] = readSineCosine(planeIndex / planeCount * System.Math.PI);
		const normal = blendGroundNormal([-sine, 0, cosine], groundNormal);
		const firstVertex = arrays.positions.length / 3;
		for (let segment = 0; segment <= segmentCount; ++segment) {
			const ratio = segment / segmentCount;
			for (const side of [-1, 1]) {
				arrays.positions.push(cosine * halfWidth * side, height * ratio, sine * halfWidth * side);
				arrays.normals.push(normal[0], normal[1], normal[2]);
				arrays.uvs.push(0.5 + side * 0.5, 1 - ratio);
				arrays.colors.push(color[0], color[1], color[2]);
			}
		}
		for (let segment = 0; segment < segmentCount; ++segment) {
			const lower = firstVertex + segment * 2;
			arrays.indices.push(lower, lower + 1, lower + 2, lower + 1, lower + 3, lower + 2);
		}
	}
	return createTwoSidedArrays(arrays);
}
