//==============================================================================
// 두 엔진이 같이 쓰는 뿌리기 자료. (러스트 판 짝: src/graphics3d/foliagedata.rs 시험의 create_fixture_foliage, 같은 편집을 같은 차례로 한다)
// - 지형 위 뿌리기(간격, 기울기, 높이, 레이어, 눕기, 풀림), 거듭 칠하기, 지우기와 솎기, 하나 놓기와 고치기, 땅에 다시 붙이기, 되돌리기를 모두 거친다. 결과의 바이트가 testdata/foliagedata.bin 이다.
//==============================================================================
import { FoliageData } from "../../src/graphics3d/foliagedata.js";
import { createFixtureTerrain } from "./terraindatafixture.mjs";

export function createFixtureFoliage() {
	const terrainData = createFixtureTerrain();
	const foliageData = FoliageData.create({ cellSize: 8 });
	foliageData.addType({ name: "Pine", levels: [{ source: "pine_near.glb", endDistance: 30 }, { source: "pine_far.glb", endDistance: 90.5 }], density: 0.2, minimumSpacing: 1.5, minimumScale: 0.7, maximumScale: 1.4, heightVariation: 0.2, maximumSlope: 0.9, windInfluence: 0.25, minimumTint: [0.8, 0.85, 0.7] });
	foliageData.addType({ name: "풀", levels: [{ endDistance: 40 }], density: 3, surfaceAlign: 1, layerIndex: 3, minimumLayerWeight: 0.25, windInfluence: 1, shadowDistance: 0, minimumTint: [0.5, 0.9, 0.4], maximumTint: [0.9, 1, 0.6] });
	foliageData.addType({ name: "Rock", density: 0.1, minimumSlope: 0.1, minimumHeight: 0.5, maximumHeight: 7, surfaceAlign: 0.6, verticalOffset: -0.05, minimumYaw: -1, maximumYaw: 9 });
	foliageData.scatter(0, { x: 20, z: 12, radius: 18, falloff: 0.4, seed: 11 }, terrainData);
	for (let step = 0; step < 5; ++step) {
		foliageData.scatter(1, { x: 14 + step * 3, z: 12, radius: 5, falloff: 1, strength: 0.8, seed: step - 2 }, terrainData);
	}
	foliageData.scatter(2, { x: 16, z: 10, radius: 14, seed: 4000000000 }, (x, z) => ({ height: 2 + x * 0.1 - z * 0.05, normal: { x: -0.1, y: 1, z: 0.05 } }));
	foliageData.erase({ x: 24, z: 12, radius: 3 }, [0, 1]);
	foliageData.erase({ x: 18, z: 12, radius: 4, strength: 0.7, falloff: 0.5, seed: 9 });
	foliageData.placeInstance(0, 5.5, 6.25, terrainData, { seed: 21 });
	foliageData.placeInstance(2, 33, 20, terrainData, { yaw: 2.5, scale: 3, tint: [1, 0.5, 0.25] });
	foliageData.addInstance(2, { position: [-3, 1.5, -20], rotation: [0.5, -0.5, 0.1, -0.7], widthScale: 0.5, heightScale: 2.5, tint: [0.2, 0.4, 0.6, 0.8] });
	foliageData.updateInstance(foliageData.findNearestInstance(33, 20, 1), { position: [34, 2, 21], heightScale: 4 });
	const region = terrainData.raiseHeights({ x: 18, z: 10, radius: 6, strength: 2 });
	foliageData.snapToSurface(terrainData, FoliageData.readTerrainArea(terrainData, region), [0, 1]);
	const change = foliageData.scatter(0, { x: 20, z: 12, radius: 18, seed: 5 }, terrainData);
	foliageData.revertChange(change);
	return foliageData;
}

//==============================================================================
// 밀도 배율을 받는 종류가 든 자료. (판 2 의 바이트 testdata/foliagedensity.bin, 배율마다 남는 번호 testdata/foliagedensity.json, 러스트 짝 create_density_foliage)
//==============================================================================
export function createDensityFoliage() {
	const foliageData = FoliageData.create({ cellSize: 16 });
	const readGround = (x, z) => ({ height: x * 0.1 - z * 0.05, normal: { x: -0.1, y: 1, z: 0.05 } });
	foliageData.addType({ name: "grass", density: 1.5, isDensityScaled: true });
	foliageData.addType({ name: "tree", density: 0.05, minimumSpacing: 2 });
	foliageData.scatter(0, { x: 3, z: -4, radius: 20, seed: 3 }, readGround);
	foliageData.scatter(1, { x: 3, z: -4, radius: 20, seed: 4 }, readGround);
	return foliageData;
}
