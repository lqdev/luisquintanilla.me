(function () {
  'use strict';

  function initMemexFilters() {
    var root = document.querySelector('.ai-memex-index');
    var list = document.getElementById('memex-entry-list');
    var search = document.getElementById('memex-search');
    var status = document.getElementById('memex-filter-status');
    if (!root || !list || !status) return;

    var buttons = Array.prototype.slice.call(root.querySelectorAll('.ai-memex-filter-btn[data-filter]'));
    var items = Array.prototype.slice.call(list.querySelectorAll('.ai-memex-list-item[data-entry-type]'));
    var activeType = 'all';

    function applyFilters() {
      var query = search ? search.value.trim().toLocaleLowerCase() : '';
      var visible = 0;

      items.forEach(function (item) {
        var matchesType = activeType === 'all' || item.getAttribute('data-entry-type') === activeType;
        var matchesQuery = !query || item.textContent.toLocaleLowerCase().indexOf(query) !== -1;
        item.hidden = !(matchesType && matchesQuery);
        if (!item.hidden) visible += 1;
      });

      status.textContent = visible === items.length
        ? 'Showing all ' + items.length + ' entries.'
        : 'Showing ' + visible + ' of ' + items.length + ' entries.';
    }

    buttons.forEach(function (button) {
      button.addEventListener('click', function () {
        activeType = button.getAttribute('data-filter') || 'all';
        buttons.forEach(function (candidate) {
          var active = candidate === button;
          candidate.classList.toggle('active', active);
          candidate.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        applyFilters();
      });
    });

    if (search) search.addEventListener('input', applyFilters);
    applyFilters();
  }

  function loadD3() {
    if (typeof window.d3 !== 'undefined') return Promise.resolve(window.d3);

    if (window.memexD3Promise) return window.memexD3Promise;

    window.memexD3Promise = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = '/assets/lib/d3/d3.v7.min.js';
      script.async = true;
      script.onload = function () {
        if (typeof window.d3 === 'undefined') {
          reject(new Error('D3 did not initialize'));
          return;
        }
        resolve(window.d3);
      };
      script.onerror = function () { reject(new Error('D3 failed to load')); };
      document.head.appendChild(script);
    });
    return window.memexD3Promise;
  }

  function loadMemexGraph(container) {
    container.setAttribute('aria-busy', 'true');
    Promise.all([
      loadD3(),
      fetch('/resources/ai-memex/graph.json').then(function (response) {
        if (!response.ok) throw new Error('graph.json returned ' + response.status);
        return response.json();
      })
    ]).then(function (values) {
      renderGraph(container, values[1], values[0]);
    }).catch(function () {
      container.setAttribute('aria-busy', 'false');
      container.innerHTML = '<p class="ai-memex-graph-error" role="alert">Could not load the knowledge graph. Use the entry list below.</p>';
    });
  }

  function renderGraph(container, data, d3) {
    var context = document.getElementById('memex-graph-context');
    var width = container.clientWidth || 960;
    var height = container.clientHeight || 640;
    var nodeMap = {};
    var entityMap = {};
    var symbolHexagon = {
      draw: function (drawingContext, size) {
        var radius = Math.sqrt(size / (3 * Math.sqrt(3) / 2));
        for (var index = 0; index < 6; index += 1) {
          var angle = Math.PI / 3 * index;
          var x = Math.cos(angle) * radius;
          var y = Math.sin(angle) * radius;
          if (index === 0) drawingContext.moveTo(x, y);
          else drawingContext.lineTo(x, y);
        }
        drawingContext.closePath();
      }
    };
    var entryTypes = {
      pattern: d3.symbolCircle,
      research: d3.symbolDiamond,
      reference: d3.symbolSquare,
      'project-report': symbolHexagon,
      'blog-post': d3.symbolTriangle
    };

    data.nodes.forEach(function (node) { nodeMap[node.id] = node; });
    (data.entities || []).forEach(function (entity) {
      entityMap[entity.id] = entity;
      entityMap[entity.id.toLocaleLowerCase()] = entity;
    });

    var links = data.edges.filter(function (edge) {
      return nodeMap[edge.source] && nodeMap[edge.target];
    }).map(function (edge) {
      return {
        source: edge.source,
        target: edge.target,
        weight: edge.weight,
        reason: edge.reason,
        type: edge.type
      };
    });

    var nodes = data.nodes.map(function (node) {
      return {
        id: node.id,
        title: node.title,
        entryType: node.entryType,
        url: node.url,
        description: node.description,
        sourceProject: node.sourceProject,
        connectionCount: node.connectionCount,
        radius: Math.max(7, Math.min(17, 6 + node.connectionCount * 0.25))
      };
    });

    container.innerHTML = '';
    container.setAttribute('aria-busy', 'false');
    container.dataset.loaded = 'true';
    container.dataset.nodeCount = String(nodes.length);
    container.dataset.edgeCount = String(links.length);
    var stage = container.closest('.ai-memex-graph-stage');
    if (stage) stage.classList.add('is-ready');

    var svg = d3.select(container)
      .append('svg')
      .attr('width', width)
      .attr('height', height)
      .attr('viewBox', [0, 0, width, height])
      .attr('role', 'group')
      .attr('aria-hidden', 'true')
      .attr('aria-label', 'Interactive graph nodes');

    var graphLayer = svg.append('g');
    var zoom = d3.zoom()
      .scaleExtent([0.25, 5])
      .on('zoom', function (event) {
        graphLayer.attr('transform', event.transform);
        container.dataset.zoom = event.transform.k.toFixed(2);
      });
    svg.call(zoom);

    var simulation = d3.forceSimulation(nodes)
      .force('link', d3.forceLink(links).id(function (node) { return node.id; }).distance(88))
      .force('charge', d3.forceManyBody().strength(-145))
      .force('center', d3.forceCenter(width / 2, height / 2))
      .force('collision', d3.forceCollide().radius(function (node) { return node.radius + 7; }));

    var edge = graphLayer.append('g')
      .attr('class', 'memex-graph-edges')
      .selectAll('line')
      .data(links)
      .join('line')
      .attr('class', 'memex-graph-edge')
      .attr('data-edge-type', function (link) { return link.type; })
      .attr('stroke-width', function (link) { return Math.max(1, link.weight * 2); });

    var node = graphLayer.append('g')
      .attr('class', 'memex-graph-nodes')
      .selectAll('g')
      .data(nodes)
      .join('g')
      .attr('class', 'memex-graph-node')
      .attr('data-node-id', function (item) { return item.id; })
      .attr('data-entry-type', function (item) { return item.entryType; })
      .attr('tabindex', '-1')
      .attr('role', 'button')
      .attr('aria-label', function (item) {
        return item.title + ', ' + item.entryType + ', ' + item.connectionCount + ' relationships. Press Enter to open.';
      })
      .call(d3.drag()
        .on('start', dragStarted)
        .on('drag', dragged)
        .on('end', dragEnded));

    node.append('path')
      .attr('class', function (item) { return 'memex-graph-mark ai-memex-type-' + item.entryType; })
      .attr('d', function (item) {
        var symbol = entryTypes[item.entryType] || d3.symbolCross;
        return d3.symbol().type(symbol).size(item.radius * item.radius * 5)();
      });

    node.append('text')
      .attr('class', 'memex-graph-label')
      .attr('dx', function (item) { return item.radius + 5; })
      .attr('dy', '0.35em')
      .text(function (item) {
        var title = item.title.replace(/^Pattern:\s*|^Research:\s*|^Project Report:\s*/i, '');
        return title.length > 28 ? title.substring(0, 26) + '…' : title;
      });

    function endpointId(endpoint) {
      return typeof endpoint === 'object' ? endpoint.id : endpoint;
    }

    function relationEndpoint(edge, selectedId) {
      var source = endpointId(edge.source);
      var target = endpointId(edge.target);
      var relatedId = source === selectedId ? target : source;
      return {
        id: relatedId,
        node: nodeMap[relatedId],
        entity: entityMap[relatedId] || entityMap[relatedId.toLocaleLowerCase()]
      };
    }

    function clearSelection() {
      node.classed('is-selected', false);
      container.dataset.selectedNode = '';
      if (!context) return;
      context.innerHTML =
        '<h3>Selected entry</h3>' +
        '<p class="ai-memex-graph-context-empty">Choose a graph node or an entry from the list to inspect its relationships.</p>';
    }

    function appendTextElement(parent, tagName, className, text) {
      var child = document.createElement(tagName);
      if (className) child.className = className;
      child.textContent = text;
      parent.appendChild(child);
      return child;
    }

    function selectNode(item) {
      node.classed('is-selected', function (candidate) { return candidate.id === item.id; });
      container.dataset.selectedNode = item.id;
      if (!context) return;

      context.innerHTML = '';
      var heading = appendTextElement(context, 'h3', '', item.title);
      heading.id = 'memex-selected-node-title';
      appendTextElement(context, 'p', 'ai-memex-graph-context-type', item.entryType + ' · ' + item.connectionCount + ' relationships');
      if (item.description) appendTextElement(context, 'p', '', item.description);

      var link = appendTextElement(context, 'a', 'ai-memex-graph-open', 'Open entry');
      link.href = item.url;
      link.setAttribute('aria-describedby', heading.id);

      var relationships = data.edges.filter(function (relationship) {
        return relationship.source === item.id || relationship.target === item.id;
      });
      if (!relationships.length) return;

      appendTextElement(context, 'h4', '', 'Relationships from graph.json');
      var list = document.createElement('ul');
      list.className = 'ai-memex-graph-relationships';
      relationships.forEach(function (relationship) {
        var endpoint = relationEndpoint(relationship, item.id);
        var listItem = document.createElement('li');
        var relationshipName = endpoint.node
          ? endpoint.node.title
          : endpoint.entity
            ? endpoint.entity.label
            : endpoint.id;
        var relationshipUrl = endpoint.node
          ? endpoint.node.url
          : endpoint.entity && endpoint.entity.sameAs && endpoint.entity.sameAs.length
            ? endpoint.entity.sameAs[0]
            : null;
        if (relationshipUrl) {
          var relationshipLink = document.createElement('a');
          relationshipLink.href = relationshipUrl;
          relationshipLink.textContent = relationshipName;
          listItem.appendChild(relationshipLink);
        } else {
          appendTextElement(listItem, 'span', '', relationshipName);
        }
        appendTextElement(listItem, 'span', 'ai-memex-edge-reason', ' — ' + relationship.reason + ' (' + relationship.type + ')');
        list.appendChild(listItem);
      });
      context.appendChild(list);
    }

    node.on('mouseenter', function (event, item) {
      selectNode(item);
    })
      .on('click', function (event, item) {
        if (event.defaultPrevented) return;
        event.preventDefault();
        window.location.href = item.url;
      })
      .on('focus', function (event, item) {
        selectNode(item);
      })
      .on('keydown', function (event, item) {
        if (event.key === 'Enter') {
          event.preventDefault();
          window.location.href = item.url;
        } else if (event.key === ' ') {
          event.preventDefault();
          selectNode(item);
        }
      });

    document.querySelectorAll('#memex-graph-list [data-node-id]').forEach(function (listItem) {
      listItem.addEventListener('focusin', function () {
        var selected = nodes.find(function (candidate) {
          return candidate.id === listItem.getAttribute('data-node-id');
        });
        if (selected) selectNode(selected);
      });
    });

    simulation.on('tick', function () {
      edge
        .attr('x1', function (link) { return link.source.x; })
        .attr('y1', function (link) { return link.source.y; })
        .attr('x2', function (link) { return link.target.x; })
        .attr('y2', function (link) { return link.target.y; });
      node.attr('transform', function (item) {
        item.x = Math.max(item.radius, Math.min(width - item.radius, item.x));
        item.y = Math.max(item.radius, Math.min(height - item.radius, item.y));
        return 'translate(' + item.x + ',' + item.y + ')';
      });
    });

    document.querySelectorAll('[data-graph-action]').forEach(function (button) {
      button.disabled = false;
      button.addEventListener('click', function () {
        var action = button.getAttribute('data-graph-action');
        if (action === 'zoom-in') {
          svg.transition().duration(200).call(zoom.scaleBy, 1.4);
        } else if (action === 'zoom-out') {
          svg.transition().duration(200).call(zoom.scaleBy, 0.7);
        } else if (action === 'reset') {
          svg.transition().duration(250).call(zoom.transform, d3.zoomIdentity);
          nodes.forEach(function (item) {
            item.fx = null;
            item.fy = null;
          });
          clearSelection();
          simulation.alpha(1).restart();
        }
      });
    });

    function dragStarted(event) {
      if (!event.active) simulation.alphaTarget(0.3).restart();
      event.subject.fx = event.subject.x;
      event.subject.fy = event.subject.y;
    }

    function dragged(event) {
      event.subject.fx = event.x;
      event.subject.fy = event.y;
    }

    function dragEnded(event) {
      if (!event.active) simulation.alphaTarget(0);
      event.subject.fx = null;
      event.subject.fy = null;
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    initMemexFilters();
    var graphContainer = document.getElementById('memex-graph');
    if (graphContainer && !graphContainer.dataset.loaded) {
      window.setTimeout(function () { loadMemexGraph(graphContainer); }, 250);
    }
  });
}());
