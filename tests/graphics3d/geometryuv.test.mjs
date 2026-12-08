//==============================================================================
// 기본 도형 텍스처 좌표(UV) 시험. (node tests/graphics3d/geometryuv.test.mjs)
// - 기본 도형은 모두 점마다 UV 둘을 짓는다. v 는 모두 0 ~ 1, u 는 각진 돌덩이만 이음매를 걸친 면이 1.25 까지 가고 나머지는 0 ~ 1 이다.
// - 대표 점의 값은 러스트 시험(src/graphics3d/toon/meshbuilder.rs 의 primitive_uvs_cover_every_point)과 같은 기대값이다.
//   러스트 쪽 primitive_uvs_match_original 은 이 원본의 결과를 node 로 뽑아 모든 값을 견준다. (tests/assets/geometryuvprobe.mjs)
// - UV 를 더해도 자리, 노멀, 색인은 그대로라 addPart 가 짓는 몸과 바깥선 껍데기는 바뀌지 않는다. (uvData 만 새로 생김)
//==============================================================================
import { MeshBuilder, createBoxGeometry, createRoundedBoxGeometry, createCylinderGeometry, createSphereGeometry, createLatheGeometry, createCapsuleGeometry, createTorusGeometry, createOctahedronGeometry, createFacetedChunkGeometry } from "../../src/graphics3d/toon/meshbuilder.js";
import { Matrix4 } from "../../src/base/matrix4.js";
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";

const TOLERANCE = 1e-6;

const geometryList = [
	["box", createBoxGeometry(1, 2, 3)],
	["roundedbox", createRoundedBoxGeometry(1, 0.6, 0.8, 2, 0.1)],
	["roundedboxflat", createRoundedBoxGeometry(1, 0, 0.8, 1, 0.1)],
	["cylinder", createCylinderGeometry(0.5, 0.5, 1, 8)],
	["cone", createCylinderGeometry(0, 0.4, 0.9, 12)],
	["sphere", createSphereGeometry(0.5, 12, 8, Math.PI)],
	["lathe", createLatheGeometry([[0.1, 0], [0.3, 0.5], [0.2, 1]], 4)],
	["capsule", createCapsuleGeometry(0.5, 1, 2, 8)],
	["torus", createTorusGeometry(1, 0.25, 4, 8, Math.PI * 2)],
	["torushalf", createTorusGeometry(0.5, 0.08, 8, 24, Math.PI)],
	["octahedron", createOctahedronGeometry(1)],
	["chunk", createFacetedChunkGeometry(0.5, [1, 0.85, 1.1, 0.9], [1.2, 0.6, 1])],
];

// 수와 범위.
for (const [name, geometry] of geometryList) {
	checkEqual(geometry.uvs.length, geometry.positions.length / 3 * 2, name + " 의 UV 수");
	const maximumU = name === "chunk" ? 1.25 + 1e-12 : 1;
	let isInRange = true;
	for (let valueIndex = 0; valueIndex < geometry.uvs.length; valueIndex += 2) {
		const u = geometry.uvs[valueIndex];
		const v = geometry.uvs[valueIndex + 1];
		if (!(u >= 0 && u <= maximumU && v >= 0 && v <= 1)) {
			isInRange = false;
		}
	}
	check(isInRange, name + " 의 UV 가 약속 범위 안");
}

// 둥근 상자: 상자와 같은 펼침. (첫 면 -X 의 첫 점은 Y 가 - 끝, Z 가 - 끝)
checkNear(createRoundedBoxGeometry(1, 0.6, 0.8, 2, 0.1).uvs.slice(0, 2), [0, 1], TOLERANCE, "둥근 상자 첫 점");
// 반지름 0 인 둥근 상자의 면 모서리는 상자와 같다.
const rounded = createRoundedBoxGeometry(1, 2, 3, 1, 0);
const cornerUvs = [0, 3, 15, 12].flatMap((pointIndex) => rounded.uvs.slice(pointIndex * 2, pointIndex * 2 + 2));
checkNear(cornerUvs, createBoxGeometry(1, 2, 3).uvs.slice(0, 8), TOLERANCE, "반지름 0 둥근 상자의 첫 면 네 모서리");
// 원기둥: 옆면 위 테두리 v 0, 아래 1, 둘레 u. 위 뚜껑 가운데 (0.5, 0.5), 각 0 은 (1, 0.5), 각 π/4 는 (0.5 + 0.5 cos, 0.5 - 0.5 sin).
const cylinder = createCylinderGeometry(0.5, 0.5, 1, 8);
checkNear(cylinder.uvs.slice(0, 6), [0, 0, 0, 1, 0.125, 0], TOLERANCE, "원기둥 옆면");
checkNear(cylinder.uvs.slice(16 * 2, 18 * 2), [1, 0, 1, 1], TOLERANCE, "원기둥 옆면 이음매");
checkNear(cylinder.uvs.slice(18 * 2, 21 * 2), [0.5, 0.5, 1, 0.5, 0.853553390593, 0.146446609407], TOLERANCE, "원기둥 위 뚜껑");
// 돌려 깎기: 옆모습 차례로 위가 v 0.
checkNear(createLatheGeometry([[0.1, 0], [0.3, 0.5], [0.2, 1]], 4).uvs.slice(0, 8), [0, 1, 0, 0.5, 0, 0, 0.25, 1], TOLERANCE, "돌려 깎기");
// 캡슐: 아래 끝 v 1, 위 끝 v 0, 가운데 원기둥 아래 테두리는 옆모습 길이의 몫. (반구 마디 둘의 현 길이 0.5 x 2 sin(π/8))
const capsule = createCapsuleGeometry(0.5, 1, 2, 8);
const chord = 2 * 0.5 * Math.sin(Math.PI / 8);
checkNear([capsule.uvs[1], capsule.uvs[2 * 2 + 1], capsule.uvs[5 * 2 + 1]], [1, 1 - chord * 2 / (chord * 4 + 1), 0], TOLERANCE, "캡슐 v");
// 고리: u 는 고리 몫, v 는 관 바깥 둘레가 1.
const torus = createTorusGeometry(1, 0.25, 4, 8, Math.PI * 2);
checkNear([torus.uvs[0], torus.uvs[1], torus.uvs[8 * 2], torus.uvs[8 * 2 + 1], torus.uvs[9 * 2], torus.uvs[9 * 2 + 1]], [0, 1, 1, 1, 0, 0.75], TOLERANCE, "고리");
// 팔면체 첫 면 (-X, -Y, -Z): 경도 0.75, 극은 면 가운데 경도 0.625, 0.5. 위도 0.5, 1, 0.5.
checkNear(createOctahedronGeometry(1).uvs.slice(0, 6), [0.75, 0.5, 0.625, 1, 0.5, 0.5], TOLERANCE, "팔면체 첫 면");
// 각진 돌덩이: 반지름이 바뀌어도 UV 는 같고 면 하나의 u 폭은 0.5 를 넘지 않는다.
const chunk = createFacetedChunkGeometry(0.5, [], [1, 1, 1]);
checkEqual(JSON.stringify(chunk.uvs), JSON.stringify(createFacetedChunkGeometry(2, [], [1, 1, 1]).uvs), "각진 돌덩이 UV 는 반지름과 상관없음");
let maximumFaceWidth = 0;
let maximumChunkU = 0;
for (let valueIndex = 0; valueIndex < chunk.uvs.length; valueIndex += 6) {
	const faceU = [chunk.uvs[valueIndex], chunk.uvs[valueIndex + 2], chunk.uvs[valueIndex + 4]];
	maximumFaceWidth = Math.max(maximumFaceWidth, Math.max(...faceU) - Math.min(...faceU));
	maximumChunkU = Math.max(maximumChunkU, ...faceU);
}
check(maximumFaceWidth <= 0.5 + 1e-12, "각진 돌덩이 면 하나의 u 폭은 0.5 안 (" + maximumFaceWidth + ")");
checkNear(maximumChunkU, 1.25, 1e-12, "각진 돌덩이의 가장 큰 u");

// addPart 는 도형 UV 를 그대로 uvData 에 싣고, 몸과 바깥선은 UV 를 뺀 도형과 바이트까지 같다.
const buildArrays = (isWithUv) => {
	const builder = new MeshBuilder();
	for (const [, geometry] of geometryList) {
		const part = isWithUv ? geometry : { positions: geometry.positions, normals: geometry.normals, indices: geometry.indices };
		builder.addPart(part, Matrix4.createTranslation(0.1, 0.2, 0.3), "#80a0c0");
	}
	return builder.readArrays();
};
const withUvArrays = buildArrays(true);
const withoutUvArrays = buildArrays(false);
checkEqual(JSON.stringify(Array.from(withUvArrays.vertexData)), JSON.stringify(Array.from(withoutUvArrays.vertexData)), "UV 를 더해도 몸 꼭짓점은 그대로");
checkEqual(JSON.stringify(Array.from(withUvArrays.indexData)), JSON.stringify(Array.from(withoutUvArrays.indexData)), "UV 를 더해도 색인은 그대로");
checkEqual(JSON.stringify(Array.from(withUvArrays.outlineVertexData)), JSON.stringify(Array.from(withoutUvArrays.outlineVertexData)), "UV 를 더해도 바깥선 껍데기는 그대로");
checkNear(Array.from(withUvArrays.uvData), geometryList.flatMap(([, geometry]) => geometry.uvs), 1e-6, "addPart 가 도형 UV 를 차례대로 싣는다");

finish("geometryuv");
