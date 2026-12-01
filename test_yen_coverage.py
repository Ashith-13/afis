import json
import networkx as nx
from itertools import islice

with open("afis-backend/src/config/hubs.json", "r") as f:
    hubs_data = json.load(f)

G = nx.Graph()
stations = [h["name"] for h in hubs_data["stations"]]
for h in hubs_data["stations"]:
    G.add_node(h["name"])

for c in hubs_data["verifiedCorridors"]:
    G.add_edge(c["from"], c["to"], weight=c["distanceKm"])

print(f"Graph nodes: {G.number_of_nodes()}, edges: {G.number_of_edges()}")

total_pairs = 0
pairs_with_k1 = 0
pairs_with_k2 = 0
pairs_with_k3 = 0
missing_k3_pairs = []

for src in stations:
    for dst in stations:
        if src == dst:
            continue
        total_pairs += 1
        # Yen K=3 shortest paths
        try:
            paths = list(islice(nx.shortest_simple_paths(G, src, dst, weight="weight"), 3))
            if len(paths) >= 1:
                pairs_with_k1 += 1
            if len(paths) >= 2:
                pairs_with_k2 += 1
            if len(paths) >= 3:
                pairs_with_k3 += 1
            else:
                missing_k3_pairs.append((src, dst, len(paths)))
        except nx.NetworkXNoPath:
            pass

print(f"Total ordered O-D pairs: {total_pairs}")
print(f"Pairs with >= 1 path: {pairs_with_k1} ({pairs_with_k1/total_pairs*100:.2f}%)")
print(f"Pairs with >= 2 paths: {pairs_with_k2} ({pairs_with_k2/total_pairs*100:.2f}%)")
print(f"Pairs with >= 3 paths: {pairs_with_k3} ({pairs_with_k3/total_pairs*100:.2f}%)")
print(f"Missing 3-path pairs count: {len(missing_k3_pairs)}")
for item in missing_k3_pairs:
    print(f"  {item[0]} -> {item[1]}: only {item[2]} simple paths found")

