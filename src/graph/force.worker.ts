import { forceSimulation, forceLink, forceManyBody, forceCollide, forceX, forceY } from 'd3-force'
type Point = { id: string; x: number; y: number }
self.onmessage = ({ data: { nodes, links, options: o } }) => {
  const simulation = forceSimulation<Point>(nodes)
    .force(
      'links',
      forceLink<Point, { source: string | Point; target: string | Point }>(links)
        .id((n) => n.id)
        .distance(o.distance)
        .strength(o.strength),
    )
    .force('repulsion', forceManyBody().strength(-o.repulsion).distanceMax(900))
    .force('collision', forceCollide(o.collision))
    .force('x', forceX().strength(o.gravity))
    .force('y', forceY().strength(o.gravity))
    .stop()
  simulation.tick(nodes.length > 1500 ? 45 : 110)
  self.postMessage(nodes)
}
