//==============================================================================
// 두 엔진이 같이 쓰는 지형. (러스트 판 짝: src/graphics3d/terraindata.rs 시험의 create_fixture_terrain, 같은 편집을 같은 차례로 한다)
// - 붓 여섯 가지와 레이어 칠하기, 레이어 수 바꾸기를 모두 거친다. 결과의 바이트가 testdata/terraindata.bin 이다.
//==============================================================================
import { TerrainData } from "../../src/graphics3d/terraindata.js";

export function createFixtureTerrain() {
	const terrainData = TerrainData.create({ resolution: 33, width: 40, depth: 24, layerCount: 6, weightResolution: 32 });
	terrainData.addHeightNoise({ x: 20, z: 12, radius: 40, strength: 4, falloff: 0 }, 9.5, 11);
	terrainData.raiseHeights({ x: 12.3, z: 9.1, radius: 7.7, strength: 6.5, falloff: 0.8 });
	terrainData.raiseHeights({ x: 38, z: 22, radius: 6, strength: -2.25 });
	terrainData.levelHeights({ x: 28, z: 6, radius: 5, strength: 0.75, falloff: 0.3 }, 3.5);
	terrainData.flattenHeights({ x: 8, z: 18, radius: 4.5, strength: 0.6 });
	terrainData.smoothHeights({ x: 20, z: 12, radius: 9, strength: 0.9, falloff: 1 });
	terrainData.paintLayer({ x: 14, z: 10, radius: 8, strength: 0.7 }, 1);
	terrainData.paintLayer({ x: 20, z: 12, radius: 9, strength: 0.35, falloff: 1 }, 5);
	terrainData.paintLayer({ x: 24, z: 12, radius: 6, strength: 1, falloff: 0.2 }, 3);
	terrainData.paintLayer({ x: 10, z: 16, radius: 9, strength: 0.03 }, 2);
	terrainData.setLayerCount(5);
	return terrainData;
}
